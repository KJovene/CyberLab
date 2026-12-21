//! La règle de dépendance entre les couches, vérifiée sur les vrais manifestes (`cargo metadata`).

#![allow(clippy::expect_used)] // un test s'arrête à la première erreur

use std::collections::{BTreeMap, BTreeSet};
use std::process::Command;

use serde_json::{Value, json};

/// Crates du projet et ce dont chacun peut dépendre, dans le projet.
const LAYERS: [(&str, &[&str]); 6] = [
    ("cyberlab-engine", &[]),
    ("cyberlab-missions", &["cyberlab-engine"]),
    (
        "cyberlab-engine-wasm",
        &["cyberlab-engine", "cyberlab-missions"],
    ),
    (
        "cyberlab-application",
        &["cyberlab-engine", "cyberlab-missions"],
    ),
    (
        "cyberlab-infrastructure",
        &[
            "cyberlab-application",
            "cyberlab-engine",
            "cyberlab-missions",
        ],
    ),
    (
        "cyberlab-api",
        &[
            "cyberlab-application",
            "cyberlab-engine",
            "cyberlab-infrastructure",
            "cyberlab-missions",
        ],
    ),
];

/// Crates qui donnent toujours le même résultat : ni réseau, ni disque, ni hasard, ni heure réelle.
const DETERMINISTIC: [&str; 2] = ["cyberlab-engine", "cyberlab-missions"];
const NON_DETERMINISTIC_LIBRARIES: [&str; 4] = ["axum", "rand", "sqlx", "tokio"];
/// Options de `chrono` qui lisent l'horloge du système.
const CHRONO_CLOCK_FEATURES: [&str; 3] = ["clock", "default", "now"];

/// Graphe des dépendances décrit par `cargo metadata`.
struct DependencyGraph {
    /// Paquets du projet et leurs dépendances directes (nom, options).
    workspace: BTreeMap<String, Vec<Dependency>>,
    /// Nom de chaque paquet, par identifiant.
    names: BTreeMap<String, String>,
    /// Dépendances compilées de chaque paquet (celles des tests exceptées), par identifiant.
    compiled: BTreeMap<String, Vec<String>>,
}

struct Dependency {
    name: String,
    features: BTreeSet<String>,
}

impl DependencyGraph {
    fn of_workspace() -> Self {
        let output = Command::new(env!("CARGO"))
            .args(["metadata", "--format-version", "1", "--locked"])
            .args(["--manifest-path", env!("CARGO_MANIFEST_PATH")])
            .output()
            .expect("cargo se lance");
        let errors = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "cargo metadata : {errors}");
        Self::parse(&serde_json::from_slice(&output.stdout).expect("JSON de cargo metadata"))
    }

    fn parse(metadata: &Value) -> Self {
        let members: BTreeSet<String> = list(&metadata["workspace_members"]).map(text).collect();
        let mut workspace = BTreeMap::new();
        let mut names = BTreeMap::new();
        for package in list(&metadata["packages"]) {
            let (id, name) = (text(&package["id"]), text(&package["name"]));
            if members.contains(&id) {
                let direct = list(&package["dependencies"]).map(Dependency::parse);
                workspace.insert(name.clone(), direct.collect());
            }
            names.insert(id, name);
        }
        let compiled = list(&metadata["resolve"]["nodes"])
            .map(|node| {
                let targets = list(&node["deps"])
                    .filter(|dep| list(&dep["dep_kinds"]).any(|kind| kind["kind"] != "dev"))
                    .map(|dep| text(&dep["pkg"]));
                (text(&node["id"]), targets.collect())
            })
            .collect();
        Self {
            workspace,
            names,
            compiled,
        }
    }

    /// Noms de tous les paquets compilés avec `root`, à toute profondeur.
    fn libraries_of(&self, root: &str) -> BTreeSet<&str> {
        let mut found = BTreeSet::new();
        let mut pending: Vec<&String> = self
            .names
            .iter()
            .filter(|(_, name)| *name == root)
            .map(|(id, _)| id)
            .collect();
        while let Some(id) = pending.pop() {
            for target in self.compiled.get(id).into_iter().flatten() {
                if found.insert(self.names[target].as_str()) {
                    pending.push(target);
                }
            }
        }
        found
    }

    fn violations(&self) -> Vec<String> {
        let layers = BTreeMap::from(LAYERS);
        let mut violations = Vec::new();
        for (name, dependencies) in &self.workspace {
            let Some(allowed) = layers.get(name.as_str()) else {
                violations.push(format!("{name} n'a pas de couche déclarée"));
                continue;
            };
            for dependency in dependencies {
                let target = dependency.name.as_str();
                if self.workspace.contains_key(target) && !allowed.contains(&target) {
                    violations.push(format!("{name} ne doit pas dépendre de {target}"));
                }
            }
        }
        for name in DETERMINISTIC {
            for library in self.libraries_of(name) {
                if NON_DETERMINISTIC_LIBRARIES.contains(&library) {
                    violations.push(format!("{name} ne doit pas dépendre de {library}"));
                }
            }
            let direct = self.workspace.get(name).into_iter().flatten();
            if direct.into_iter().any(Dependency::reads_system_clock) {
                violations.push(format!("{name} ne doit pas lire l'horloge par chrono"));
            }
        }
        violations
    }
}

impl Dependency {
    fn parse(dependency: &Value) -> Self {
        let mut features: BTreeSet<String> = list(&dependency["features"]).map(text).collect();
        if dependency["uses_default_features"] == true {
            features.insert("default".to_owned());
        }
        Self {
            name: text(&dependency["name"]),
            features,
        }
    }

    fn reads_system_clock(&self) -> bool {
        self.name == "chrono"
            && CHRONO_CLOCK_FEATURES
                .iter()
                .any(|feature| self.features.contains(*feature))
    }
}

fn list(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

/// Projet fictif : chaque paquet avec ses dépendances directes.
fn project(packages: &[(&str, &[Value])]) -> DependencyGraph {
    let members: Vec<&str> = packages
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| name.starts_with("cyberlab-"))
        .collect();
    let described: Vec<Value> = packages
        .iter()
        .map(|(name, deps)| json!({ "id": name, "name": name, "dependencies": deps }))
        .collect();
    let nodes: Vec<Value> = packages
        .iter()
        .map(|(name, deps)| {
            let resolved: Vec<Value> = deps
                .iter()
                .map(|dep| json!({ "pkg": dep["name"], "dep_kinds": [{ "kind": dep["kind"] }] }))
                .collect();
            json!({ "id": name, "deps": resolved })
        })
        .collect();
    DependencyGraph::parse(&json!({
        "workspace_members": members,
        "packages": described,
        "resolve": { "nodes": nodes },
    }))
}

fn on(name: &str) -> Value {
    json!({ "name": name, "kind": null, "uses_default_features": true, "features": [] })
}

#[test]
fn les_crates_respectent_les_couches() {
    let graph = DependencyGraph::of_workspace();
    let declared: Vec<&str> = graph.workspace.keys().map(String::as_str).collect();
    let mut expected = LAYERS.map(|(name, _)| name);
    expected.sort_unstable();
    assert_eq!(declared, expected);
    assert_eq!(graph.violations(), Vec::<String>::new());
}

#[test]
fn une_dependance_entre_couches_interdite_est_signalee() {
    let graph = project(&[
        ("cyberlab-engine", &[on("cyberlab-missions")]),
        ("cyberlab-missions", &[on("cyberlab-engine")]),
        ("cyberlab-outils", &[]),
    ]);
    assert_eq!(
        graph.violations(),
        [
            "cyberlab-engine ne doit pas dépendre de cyberlab-missions",
            "cyberlab-outils n'a pas de couche déclarée",
        ]
    );
}

#[test]
fn une_bibliotheque_non_deterministe_est_signalee_meme_indirecte() {
    let graph = project(&[
        ("cyberlab-engine", &[on("intermediaire")]),
        ("intermediaire", &[on("tokio")]),
        ("tokio", &[]),
    ]);
    assert_eq!(
        graph.violations(),
        ["cyberlab-engine ne doit pas dépendre de tokio"]
    );
}

#[test]
fn chrono_n_est_accepte_que_sans_l_horloge_du_systeme() {
    let clock = json!({ "name": "chrono", "kind": null, "uses_default_features": false, "features": ["clock"] });
    let calendar = json!({ "name": "chrono", "kind": null, "uses_default_features": false, "features": ["alloc"] });
    for (dependency, violations) in [(on("chrono"), 1), (clock, 1), (calendar, 0)] {
        let graph = project(&[("cyberlab-missions", &[dependency]), ("chrono", &[])]);
        assert_eq!(graph.violations().len(), violations);
    }
}
