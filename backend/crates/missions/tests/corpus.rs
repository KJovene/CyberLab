//! Le moteur Rust rejoue les parties enregistrées par le moteur TypeScript et doit donner les mêmes résultats.
//! Format et règles de comparaison : `backend/corpus/README.md`.

// Lit les fichiers du corpus, et s'arrête à la première erreur de lecture.
#![allow(clippy::disallowed_methods, clippy::expect_used, clippy::panic)]

mod json_difference;
mod replay;

use std::fs;
use std::path::{Path, PathBuf};

use json_difference::difference;
use replay::{Recording, Verdict, compare};
use serde::Deserialize;
use serde_json::json;

const CORPUS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/etape-1");
/// Le corpus n'est jamais vide par erreur.
const FEWEST_SCENARIOS: usize = 60;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scenario {
    mission: String,
    started_at: String,
    #[serde(flatten)]
    recording: Recording,
}

/// Première différence entre une partie du corpus et la même jouée ici.
fn mismatch(scenario: &Scenario) -> Option<String> {
    let mission = cyberlab_missions::registry()
        .get(&scenario.mission)
        .expect("mission connue");
    let started_at_ms = milliseconds(&scenario.started_at);
    match compare(mission, started_at_ms, &scenario.recording) {
        Verdict::Same => None,
        Verdict::Different(difference) => Some(difference),
        Verdict::Refused { line, message } => Some(format!("{line} : {message}")),
    }
}

fn scenarios() -> Vec<Scenario> {
    let mut files: Vec<PathBuf> = fs::read_dir(CORPUS)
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
fn chaque_partie_du_corpus_est_reproduite() {
    let scenarios = scenarios();
    assert!(scenarios.len() >= FEWEST_SCENARIOS, "corpus incomplet");
    let found: Vec<String> = scenarios.iter().filter_map(mismatch).collect();
    assert!(
        found.is_empty(),
        "{} différence(s)\n{}",
        found.len(),
        found.join("\n")
    );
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
