//! Les dépendances déclarées par chaque crate, vérifiées sur les vrais manifestes (`cargo metadata`).

// Lance `cargo metadata`, et s'arrête à la première erreur.
#![allow(clippy::disallowed_types, clippy::expect_used)]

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

/// Crates qui donnent toujours le même résultat, et les seules bibliothèques extérieures qu'ils déclarent.
/// Une nouvelle bibliothèque ne s'ajoute ici que si elle ne lit ni l'heure, ni le disque, ni le réseau, ni le
/// hasard.
const DETERMINISTIC: [(&str, &[&str]); 2] = [
    ("cyberlab-engine", &["serde", "serde_json", "thiserror"]),
    ("cyberlab-missions", &["serde", "serde_json"]),
];

/// Outils qui ne servent pas au jeu : les crates ci-dessus ne peuvent les déclarer que facultatifs, donc absents
/// du serveur et du navigateur.
const OPTIONAL_TOOLS: [&str; 1] = ["ts-rs"];

/// Dépendances déclarées par chaque crate du projet, de toute sorte : normales, de test, de construction,
/// facultatives ou propres à une plateforme.
struct Workspace {
    dependencies: BTreeMap<String, BTreeSet<Dependency>>,
    /// Fonctionnalités actives sans être demandées, par crate.
    default_features: BTreeMap<String, BTreeSet<String>>,
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Dependency {
    name: String,
    is_optional: bool,
}

impl Workspace {
    fn load() -> Self {
        let output = Command::new(env!("CARGO"))
            .args(["metadata", "--format-version", "1", "--locked", "--no-deps"])
            .args(["--manifest-path", env!("CARGO_MANIFEST_PATH")])
            .output()
            .expect("cargo se lance");
        let errors = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "cargo metadata : {errors}");
        Self::parse(&serde_json::from_slice(&output.stdout).expect("JSON de cargo metadata"))
    }

    /// `metadata` : sortie de `cargo metadata --no-deps`, qui ne décrit que les crates du projet.
    fn parse(metadata: &Value) -> Self {
        let dependencies = list(&metadata["packages"])
            .map(|package| {
                let name = text(&package["name"]);
                // Un crate peut dépendre de lui-même pour ses tests, afin d'y activer ce qui leur sert.
                let is_itself = |dep: &&Value| dep["name"] == name.as_str() && dep["kind"] == "dev";
                let declared = list(&package["dependencies"]).filter(|dep| !is_itself(dep));
                let declared = declared.map(|dep| Dependency {
                    name: text(&dep["name"]),
                    is_optional: dep["optional"] == true,
                });
                (name.clone(), declared.collect())
            })
            .collect();
        let default_features = list(&metadata["packages"])
            .map(|package| (text(&package["name"]), default_features(package)))
            .collect();
        Self {
            dependencies,
            default_features,
        }
    }

    fn violations(&self) -> Vec<String> {
        let layers = BTreeMap::from(LAYERS);
        let libraries = BTreeMap::from(DETERMINISTIC);
        let mut violations = Vec::new();
        for (name, dependencies) in &self.dependencies {
            let Some(allowed_layers) = layers.get(name.as_str()) else {
                violations.push(format!("{name} n'a pas de couche déclarée"));
                continue;
            };
            let allowed_libraries = libraries.get(name.as_str());
            for dependency in dependencies {
                let target = dependency.name.as_str();
                let allowed = if layers.contains_key(target) {
                    allowed_layers.contains(&target)
                } else {
                    allowed_libraries.is_none_or(|libraries| {
                        libraries.contains(&target)
                            || (dependency.is_optional && OPTIONAL_TOOLS.contains(&target))
                    })
                };
                if !allowed {
                    violations.push(format!("{name} ne doit pas dépendre de {target}"));
                }
            }
        }
        for (name, features) in &self.default_features {
            if features.iter().any(|feature| generates_types(feature)) {
                violations.push(format!("{name} active le générateur de types par défaut"));
            }
        }
        violations
    }
}

/// Ce que `default` active de proche en proche, et ce que le crate demande à ses dépendances.
fn default_features(package: &Value) -> BTreeSet<String> {
    let requested = list(&package["dependencies"]).flat_map(|dep| list(&dep["features"]));
    let mut active: BTreeSet<String> = requested.map(text).collect();
    let mut pending = vec!["default".to_owned()];
    while let Some(feature) = pending.pop() {
        let enabled = list(&package["features"][&feature]).map(text);
        pending.extend(enabled.filter(|name| !active.contains(name)));
        active.insert(feature);
    }
    active
}

/// `typescript`, `cyberlab-engine/typescript`, `dep:ts-rs`…
fn generates_types(feature: &str) -> bool {
    let name = feature.rsplit(['/', ':']).next();
    name.is_some_and(|name| name == "typescript" || OPTIONAL_TOOLS.contains(&name))
}

fn list(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

/// Projet fictif : chaque crate avec ses dépendances déclarées.
fn project(packages: &[(&str, &[Value])]) -> Workspace {
    let described: Vec<Value> = packages
        .iter()
        .map(|(name, deps)| json!({ "name": name, "dependencies": deps }))
        .collect();
    Workspace::parse(&json!({ "packages": described }))
}

fn on(name: &str) -> Value {
    json!({ "name": name, "kind": null, "optional": false, "target": null })
}

#[test]
fn les_crates_respectent_les_couches() {
    let workspace = Workspace::load();
    let declared: Vec<&str> = workspace.dependencies.keys().map(String::as_str).collect();
    let mut expected = LAYERS.map(|(name, _)| name);
    expected.sort_unstable();
    assert_eq!(declared, expected);
    assert_eq!(workspace.violations(), Vec::<String>::new());
}

#[test]
fn un_crate_peut_dependre_de_lui_meme_pour_ses_tests_seulement() {
    let itself = json!({ "name": "cyberlab-missions", "kind": "dev" });
    let workspace = project(&[
        ("cyberlab-engine", &[]),
        ("cyberlab-missions", &[on("cyberlab-engine"), itself]),
    ]);
    assert_eq!(workspace.violations(), Vec::<String>::new());
    let normal = project(&[("cyberlab-missions", &[on("cyberlab-missions")])]);
    assert_eq!(
        normal.violations(),
        ["cyberlab-missions ne doit pas dépendre de cyberlab-missions"]
    );
}

#[test]
fn une_dependance_entre_couches_interdite_est_signalee() {
    let workspace = project(&[
        ("cyberlab-engine", &[on("cyberlab-missions")]),
        ("cyberlab-missions", &[on("cyberlab-engine")]),
        ("cyberlab-outils", &[]),
    ]);
    assert_eq!(
        workspace.violations(),
        [
            "cyberlab-engine ne doit pas dépendre de cyberlab-missions",
            "cyberlab-outils n'a pas de couche déclarée",
        ]
    );
}

#[test]
fn le_moteur_et_les_missions_ne_declarent_que_des_bibliotheques_connues() {
    let test_only = json!({ "name": "rand", "kind": "dev" });
    let build = json!({ "name": "cc", "kind": "build" });
    let on_one_platform = json!({ "name": "js-sys", "kind": null, "target": "cfg(wasm32)" });
    let workspace = project(&[
        ("cyberlab-engine", &[on("serde"), test_only, build]),
        ("cyberlab-missions", &[on_one_platform]),
        ("cyberlab-api", &[on("tokio")]),
    ]);
    assert_eq!(
        workspace.violations(),
        [
            "cyberlab-engine ne doit pas dépendre de cc",
            "cyberlab-engine ne doit pas dépendre de rand",
            "cyberlab-missions ne doit pas dépendre de js-sys",
        ]
    );
}

#[test]
fn le_generateur_de_types_reste_facultatif_dans_le_moteur() {
    let optional = json!({ "name": "ts-rs", "kind": null, "optional": true });
    let workspace = project(&[
        ("cyberlab-engine", &[on("ts-rs")]),
        ("cyberlab-missions", &[optional]),
    ]);
    assert_eq!(
        workspace.violations(),
        ["cyberlab-engine ne doit pas dépendre de ts-rs"]
    );
}

#[test]
fn une_dependance_facultative_hors_de_la_liste_est_refusee() {
    let optional = |name: &str| json!({ "name": name, "kind": null, "optional": true });
    let workspace = project(&[
        ("cyberlab-engine", &[optional("ts-rs"), optional("rand")]),
        ("cyberlab-missions", &[optional("chrono")]),
    ]);
    assert_eq!(
        workspace.violations(),
        [
            "cyberlab-engine ne doit pas dépendre de rand",
            "cyberlab-missions ne doit pas dépendre de chrono",
        ]
    );
}

#[test]
fn le_generateur_de_types_n_est_jamais_actif_par_defaut() {
    let package = |name: &str, features: Value, dependencies: Value| json!({ "packages": [{ "name": name, "features": features, "dependencies": dependencies }] });
    let violations = |metadata| Workspace::parse(&metadata).violations();
    let feature = json!(["dep:ts-rs", "cyberlab-engine/typescript"]);
    let name = "cyberlab-api";
    let refused = ["cyberlab-api active le générateur de types par défaut"];

    let on_request = json!({ "default": ["http"], "http": [], "typescript": feature });
    assert!(violations(package(name, on_request, json!([]))).is_empty());
    for default in ["typescript", "dep:ts-rs", "cyberlab-engine/typescript"] {
        let features = json!({ "default": [default], "typescript": feature });
        assert_eq!(violations(package(name, features, json!([]))), refused);
    }
    let through_another =
        json!({ "default": ["tout"], "tout": ["typescript"], "typescript": feature });
    assert_eq!(
        violations(package(name, through_another, json!([]))),
        refused
    );
    let from_dependency = json!([{ "name": "cyberlab-engine", "features": ["typescript"] }]);
    assert_eq!(
        violations(package(name, json!({}), from_dependency)),
        refused
    );
}
