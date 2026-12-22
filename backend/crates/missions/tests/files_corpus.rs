//! Le système de fichiers Rust rejoue les suites d'opérations enregistrées par le moteur TypeScript.
//! Format : « Opérations sur les fichiers » de `backend/corpus/README.md`.

// Lit les fichiers du corpus, et s'arrête à la première erreur de lecture.
#![allow(clippy::disallowed_methods, clippy::expect_used, clippy::panic)]

mod file_suites;
mod json_difference;
mod nodes;
mod short_form;

use std::fs;
use std::path::{Path, PathBuf};

use file_suites::{FileSuite, Verdict, compare};

const CORPUS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/etape-2-fichiers");
/// Le corpus n'est jamais vide par erreur.
const FEWEST_SUITES: usize = 30;

fn suites() -> Vec<FileSuite> {
    let entries = fs::read_dir(CORPUS).expect("dossier du corpus");
    let mut files: Vec<PathBuf> = entries
        .map(|entry| entry.expect("fichier du corpus").path())
        .collect();
    files.sort();
    files.iter().map(|file| read(file)).collect()
}

fn read(file: &Path) -> FileSuite {
    let json = fs::read_to_string(file).expect("fichier lisible");
    serde_json::from_str(&json).unwrap_or_else(|error| panic!("{} : {error}", file.display()))
}

fn mismatch(suite: &FileSuite) -> Option<String> {
    match compare(suite) {
        Verdict::Same => None,
        Verdict::AcceptedDifference => Some(format!("{} : comparaison incomplète", suite.name)),
        Verdict::Different(difference) => Some(difference),
    }
}

#[test]
fn chaque_suite_d_operations_est_reproduite() {
    let suites = suites();
    assert!(suites.len() >= FEWEST_SUITES, "corpus incomplet");
    let found: Vec<String> = suites.iter().filter_map(mismatch).collect();
    assert!(
        found.is_empty(),
        "{} différence(s)\n{}",
        found.len(),
        found.join("\n")
    );
}
