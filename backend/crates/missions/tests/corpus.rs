//! Le moteur Rust rejoue les parties enregistrées par le moteur TypeScript et doit donner les mêmes résultats.
//! Format et règles de comparaison : `backend/corpus/README.md`.

// Lit les fichiers du corpus, et s'arrête à la première erreur de lecture.
#![allow(clippy::disallowed_methods, clippy::expect_used, clippy::panic)]

use std::fs;
use std::path::{Path, PathBuf};

use cyberlab_engine::game::{MissionRun, RunAction, SavedAction, Transcript, Unlimited};
use serde::Deserialize;
use serde_json::{Value, json};

const CORPUS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/etape-1");
/// Le corpus n'est jamais vide par erreur.
const FEWEST_SCENARIOS: usize = 60;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scenario {
    name: String,
    mission: String,
    started_at: String,
    steps: Vec<Step>,
    #[serde(rename = "final")]
    end: Value,
}

#[derive(Deserialize)]
struct Step {
    action: Value,
    output: Value,
    prompt: String,
    events: Value,
}

/// Partie en cours de rejeu, action par action.
struct Player {
    mission: String,
    started_at_ms: i64,
    run: MissionRun,
}

impl Player {
    fn start(scenario: &Scenario) -> Self {
        let started_at_ms = milliseconds(&scenario.started_at);
        Self {
            mission: scenario.mission.clone(),
            started_at_ms,
            run: restore(&scenario.mission, started_at_ms, Vec::new()),
        }
    }

    /// Joue une action et renvoie ce que le corpus en a enregistré.
    fn play(&mut self, action: &Value) -> Value {
        let before = self.run.events().len();
        let output = match SavedAction::from(action.clone()) {
            SavedAction::Known(RunAction::Cmd { line }) => json!(self.run.execute(&line)),
            SavedAction::Known(RunAction::Hint) => json!(self.run.request_hint()),
            // Seule une sauvegarde relue peut contenir une autre action.
            other => {
                let mut actions = self.run.actions().to_vec();
                actions.push(other);
                self.run = restore(&self.mission, self.started_at_ms, actions);
                Value::Null
            }
        };
        json!({
            "output": output,
            "prompt": self.run.prompt(),
            "events": self.run.events().get(before..),
        })
    }
}

fn restore(mission: &str, started_at_ms: i64, actions: Vec<SavedAction>) -> MissionRun {
    let mission = cyberlab_missions::registry()
        .get(mission)
        .expect("mission connue");
    let transcript = Transcript::recording();
    MissionRun::restore(mission, started_at_ms, actions, transcript, &Unlimited)
        .expect("partie rejouable")
}

/// État final au format du corpus.
fn end_of(run: &MissionRun) -> Value {
    let state = json!(run.state());
    let objectives: Vec<Value> = state["objectives"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|o| json!({ "id": o["id"], "done": o["done"], "current": o["current"] }))
        .collect();
    json!({
        "done": state["done"],
        "total": state["total"],
        "captured": state["phase"] != "attack",
        "hintsUsed": state["hintsUsed"],
        "paths": state["paths"],
        "objectives": objectives,
        "xp": state["xp"],
        "actions": run.actions(),
    })
}

/// Première différence entre deux valeurs JSON ; les nombres se comparent comme des `f64`.
fn difference(place: &str, expected: &Value, actual: &Value) -> Option<String> {
    match (expected, actual) {
        (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => None,
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            let mut pairs = a.iter().zip(b).enumerate();
            pairs.find_map(|(i, (a, b))| difference(&format!("{place}[{i}]"), a, b))
        }
        (Value::Object(a), Value::Object(b)) if a.keys().eq(b.keys()) => a
            .iter()
            .find_map(|(key, value)| difference(&format!("{place}.{key}"), value, &b[key])),
        _ if expected == actual => None,
        _ => Some(format!(
            "{place}\n    attendu : {expected}\n    obtenu  : {actual}"
        )),
    }
}

/// Différences entre une partie du corpus et la même jouée ici, au plus une par étape.
fn differences(scenario: &Scenario) -> Vec<String> {
    let mut player = Player::start(scenario);
    let mut found = Vec::new();
    for (i, step) in scenario.steps.iter().enumerate() {
        let actual = player.play(&step.action);
        let expected =
            json!({ "output": step.output, "prompt": step.prompt, "events": step.events });
        let place = format!("{}, étape {} ({})", scenario.name, i + 1, step.action);
        found.extend(difference(&place, &expected, &actual));
    }
    let place = format!("{}, état final", scenario.name);
    found.extend(difference(&place, &scenario.end, &end_of(&player.run)));

    let replayed = restore(
        &scenario.mission,
        player.started_at_ms,
        player.run.actions().to_vec(),
    );
    let summary = |run: &MissionRun| json!([run.prompt(), run.events(), end_of(run)]);
    let place = format!("{}, journal rejoué", scenario.name);
    found.extend(difference(
        &place,
        &summary(&player.run),
        &summary(&replayed),
    ));
    found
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
    let found: Vec<String> = scenarios.iter().flat_map(differences).collect();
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
