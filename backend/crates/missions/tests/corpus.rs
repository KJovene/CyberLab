//! Le moteur Rust rejoue les parties enregistrées par le moteur TypeScript et doit donner les mêmes résultats.
//! Format et règles de comparaison : `backend/corpus/README.md`.

// Lit les fichiers du corpus, et s'arrête à la première erreur de lecture.
#![allow(clippy::disallowed_methods, clippy::expect_used, clippy::panic)]

mod disks;
mod json_difference;
mod nodes;
mod replay;
mod short_form;

use std::fs;
use std::path::{Path, PathBuf};

use cyberlab_engine::clock::SimClock;
use cyberlab_engine::mission::Mission;
use cyberlab_missions::testing::trial_mission;
use disks::disk_nodes;
use json_difference::difference;
use replay::{Recording, Verdict, compare};
use serde::Deserialize;
use serde_json::{Value, json};

const CORPUS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus");
/// Le corpus n'est jamais vide par erreur.
const FEWEST_STAGE_1_SCENARIOS: usize = 60;
const FEWEST_STAGE_2_SCENARIOS: usize = 290;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scenario {
    mission: String,
    started_at: String,
    #[serde(flatten)]
    recording: Recording,
}

fn mission(id: &str) -> &'static dyn Mission {
    match cyberlab_missions::registry().get(id) {
        Some(mission) => mission,
        None if id == "essai" => trial_mission().expect("mission d'essai lisible"),
        None => panic!("mission inconnue : {id}"),
    }
}

fn verdict(scenario: &Scenario) -> Verdict {
    let started_at_ms = milliseconds(&scenario.started_at);
    compare(
        mission(&scenario.mission),
        started_at_ms,
        &scenario.recording,
    )
}

fn scenarios(folder: &str) -> Vec<Scenario> {
    let mut files: Vec<PathBuf> = fs::read_dir(format!("{CORPUS}/{folder}"))
        .expect("dossier du corpus")
        .map(|entry| entry.expect("fichier du corpus").path())
        .collect();
    files.sort();
    files.iter().map(|file| read(file)).collect()
}

fn read(file: &Path) -> Scenario {
    let json = fs::read_to_string(file).expect("fichier lisible");
    serde_json::from_str(&json).unwrap_or_else(|error| panic!("{} : {error}", file.display()))
}

/// Date ISO 8601 (`2026-12-08T13:32:00.000Z`) en millisecondes depuis 1970.
fn milliseconds(iso: &str) -> i64 {
    let numbers: Vec<i64> = iso
        .split(|c: char| !c.is_ascii_digit())
        .filter_map(|part| part.parse().ok())
        .collect();
    let [year, month, day, hour, minute, second, ms] = numbers[..] else {
        panic!("date mal formée : {iso}");
    };
    // Jours écoulés depuis le 1er mars de l'an 0, puis depuis 1970.
    let (year, month) = if month > 2 {
        (year, month - 3)
    } else {
        (year - 1, month + 9)
    };
    let days = 365 * year + year / 4 - year / 100 + year / 400 + (153 * month + 2) / 5 + day - 1;
    let seconds = (((days - 719_468) * 24 + hour) * 60 + minute) * 60 + second;
    seconds * 1_000 + ms
}

#[test]
fn chaque_partie_de_l_etape_1_est_reproduite() {
    let scenarios = scenarios("etape-1");
    assert!(
        scenarios.len() >= FEWEST_STAGE_1_SCENARIOS,
        "corpus incomplet"
    );
    let found: Vec<String> = scenarios
        .iter()
        .filter_map(|scenario| match verdict(scenario) {
            Verdict::Same => None,
            Verdict::Different(difference) => Some(difference),
            Verdict::Refused { line, message } => Some(format!("{line} : {message}")),
        })
        .collect();
    assert!(
        found.is_empty(),
        "{} différence(s)\n{}",
        found.len(),
        found.join("\n")
    );
}

/// Un écran effacé ne dispense que de comparer l'affichage : un refus au mauvais moment reste une différence.
#[test]
fn un_refus_apres_un_ecran_efface_est_verifie_aussi() {
    let started = |name: &str| json!({ "type": "command_run", "name": name });
    let verdict_with = |events: Value| {
        let scenario = json!({
            "mission": "essai",
            "startedAt": "2026-12-08T13:32:00.000Z",
            "name": "ecran-efface",
            "steps": [{
                "action": { "type": "cmd", "line": "clear; ls" },
                "output": { "stdout": "", "stderr": "", "exitCode": 0, "clear": true, "chunks": [] },
                "prompt": "",
                "events": events,
            }],
            "final": {},
        });
        verdict(&serde_json::from_value(scenario).expect("scénario lisible"))
    };
    let stopped = verdict_with(json!([started("clear"), started("ls")]));
    assert!(matches!(stopped, Verdict::Refused { .. }));
    let different = verdict_with(json!([started("ls")]));
    assert!(matches!(different, Verdict::Different(_)));
}

/// Une partie de l'étape 2 est reproduite, ou arrêtée par ce qui n'est pas encore porté ; la liste des parties
/// arrêtées s'affiche avec `--nocapture`.
#[test]
fn chaque_partie_de_l_etape_2_est_reproduite_jusqu_a_ce_qui_n_est_pas_porte() {
    let scenarios = scenarios("etape-2");
    assert!(
        scenarios.len() >= FEWEST_STAGE_2_SCENARIOS,
        "corpus incomplet"
    );
    let mut differences = Vec::new();
    let mut stopped = Vec::new();
    for scenario in &scenarios {
        match verdict(scenario) {
            Verdict::Same => {}
            Verdict::Different(difference) => differences.push(difference),
            Verdict::Refused { message, .. } => {
                stopped.push(format!("{} : {message}", scenario.recording.name));
            }
        }
    }
    println!(
        "{} parties reproduites, {} arrêtées :\n{}",
        scenarios.len() - stopped.len() - differences.len(),
        stopped.len(),
        stopped.join("\n")
    );
    assert!(
        differences.is_empty(),
        "{} différence(s)\n{}",
        differences.len(),
        differences.join("\n\n")
    );
}

/// Le monde d'essai prêt à jouer : chaque nœud de chaque disque, au début d'une partie.
#[test]
fn le_monde_d_essai_est_prepare_comme_la_reference() {
    let world = mission("essai")
        .create_world(SimClock::new(milliseconds("2026-12-08T13:32:00.000Z")))
        .expect("monde constructible");
    for (_, host) in world.hosts() {
        let name = host.hostname().split('.').next().unwrap_or_default();
        let file = format!("{CORPUS}/etape-2-monde/{name}.json");
        let prepared: Value =
            serde_json::from_str(&fs::read_to_string(&file).expect("monde")).expect("JSON");
        let expected = Value::Array(prepared["nodes"].as_array().cloned().unwrap_or_default());
        let actual = Value::Array(disk_nodes(host.files()));
        assert_eq!(difference(name, &expected, &actual), None);
        let processes = prepared["processes"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        // Le terminal du joueur et son shell s'ouvrent avec la session (tâche 7).
        let is_prepared = |process: &Value| {
            process["startedAtMs"] != world.clock().now_ms() || process["ppid"] == 0
        };
        let expected: Vec<Value> = processes
            .iter()
            .filter(|p| is_prepared(p))
            .map(described_process)
            .collect();
        let actual: Vec<Value> = host
            .processes()
            .list()
            .iter()
            .map(|process| {
                json!({
                    "pid": process.pid().get(),
                    "ppid": process.parent().get(),
                    "user": process.user(),
                    "command": process.command(),
                    "startedAtMs": process.started_at_ms(),
                    "cpu": process.cpu().in_tenths(),
                    "mem": process.memory().in_tenths(),
                })
            })
            .collect();
        let place = format!("{name}, processus");
        assert_eq!(difference(&place, &json!(expected), &json!(actual)), None);
    }
}

/// Ce que le monde préparé de la référence dit d'un processus, pourcentages en dixièmes.
fn described_process(process: &Value) -> Value {
    let tenths = |percent: &Value| (percent.as_f64().unwrap_or_default() * 10.0).round();
    json!({
        "pid": process["pid"],
        "ppid": process["ppid"],
        "user": process["user"],
        "command": process["command"],
        "startedAtMs": process["startedAtMs"],
        "cpu": tenths(&process["cpu"]),
        "mem": tenths(&process["mem"]),
    })
}

#[test]
fn la_comparaison_porte_sur_les_valeurs_json() {
    let same = |a, b| difference("", &a, &b).is_none();
    assert!(same(
        json!({ "a": 1, "b": 1e21 }),
        json!({ "b": 1e21, "a": 1.0 })
    ));
    assert!(!same(json!([1, 2]), json!([2, 1])));
    assert!(!same(json!({ "a": null }), json!({})));
    assert!(!same(json!("é"), json!("e\u{301}")));
}

#[test]
fn les_dates_du_corpus_sont_lues_a_la_milliseconde() {
    assert_eq!(milliseconds("1970-01-01T00:00:00.000Z"), 0);
    assert_eq!(milliseconds("2026-12-08T13:32:00.000Z"), 1_796_736_720_000);
    assert_eq!(milliseconds("2028-02-29T23:59:58.750Z"), 1_835_481_598_750);
}
