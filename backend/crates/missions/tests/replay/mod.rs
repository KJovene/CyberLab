//! Rejeu d'une partie enregistrée par le moteur TypeScript, et comparaison. Commun au corpus (`corpus.rs`) et à
//! la comparaison aléatoire (`examples/fuzz.rs`).

use cyberlab_engine::game::{MissionRun, RunAction, SavedAction, Transcript};
use cyberlab_engine::limits::Unlimited;
use cyberlab_engine::mission::Mission;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::disks::disk_hashes;
use crate::json_difference::difference;
use crate::short_form::{short_list, short_text};

const UNPORTED: &str = "(CyberLab) pas encore porté";
/// Événements de ce que ce moteur ne simule pas encore.
const UNPORTED_EVENTS: [(&str, &str); 2] = [
    ("file_matched", "les fichiers surveillés"),
    ("process_respawned", "les relances de processus"),
];

/// Partie enregistrée.
#[derive(Deserialize)]
pub struct Recording {
    pub name: String,
    pub steps: Vec<Step>,
    #[serde(rename = "final")]
    pub end: Value,
}

#[derive(Deserialize)]
pub struct Step {
    action: Value,
    output: Value,
    prompt: String,
    events: Value,
}

/// Résultat d'une comparaison.
pub enum Verdict {
    Same,
    /// Action que le moteur Rust ne sait pas encore jouer : la suite de la partie n'est pas comparée.
    Refused {
        line: String,
        message: String,
    },
    /// Première différence.
    Different(String),
}

/// Rejoue une partie étape par étape, puis d'un coup depuis son journal enregistré.
pub fn compare(
    mission: &'static dyn Mission,
    started_at_ms: i64,
    recording: &Recording,
) -> Verdict {
    let mut player = Player::start(mission, started_at_ms);
    for (i, step) in recording.steps.iter().enumerate() {
        let place = format!("{}, étape {} ({})", recording.name, i + 1, step.action);
        if let Some(message) = unported_step(step) {
            return Verdict::Refused {
                line: step.action.to_string(),
                message: message.to_owned(),
            };
        }
        let actual = player.play(&step.action);
        if let Some(message) = refusal(&actual) {
            return match refusal_defect(step, &actual) {
                Some(defect) => Verdict::Different(format!("{place} : {defect}")),
                None => Verdict::Refused {
                    line: step.action["line"].to_string(),
                    message,
                },
            };
        }
        let expected =
            json!({ "output": step.output, "prompt": step.prompt, "events": step.events });
        let actual = in_short_form_of(&expected, actual);
        if let Some(difference) = difference(&place, &expected, &actual) {
            return Verdict::Different(difference);
        }
    }
    let has_disks = recording.end.get("disks").is_some();
    let end = end_of(&player.run, has_disks);
    let replayed = player.replay_saved_journal();
    let summary = |run: &MissionRun| json!([run.prompt(), run.events(), end_of(run, has_disks)]);
    let place = |what: &str| format!("{}, {what}", recording.name);
    let found = difference(&place("état final"), &recording.end, &end).or_else(|| {
        let live = summary(&player.run);
        difference(&place("journal rejoué"), &live, &summary(&replayed))
    });
    found.map_or(Verdict::Same, Verdict::Different)
}

/// Étape qui demande ce que ce moteur ne simule pas encore : une action pas encore portée, ou un événement d'un
/// système absent.
fn unported_step(step: &Step) -> Option<&'static str> {
    match step.action["type"].as_str() {
        Some("interrupt") => return Some("l'action interrupt"),
        Some("file-write") => return Some("l'action file-write"),
        _ => {}
    }
    let listed = match &step.events {
        Value::Array(events) => events.iter().collect::<Vec<_>>(),
        short => [&short["first"], &short["last"]]
            .into_iter()
            .flat_map(|part| part.as_array().into_iter().flatten())
            .collect(),
    };
    UNPORTED_EVENTS.iter().find_map(|(kind, what)| {
        listed
            .iter()
            .any(|event| event["type"] == *kind)
            .then_some(*what)
    })
}

/// Partie en cours de rejeu, action par action.
struct Player {
    mission: &'static dyn Mission,
    started_at_ms: i64,
    run: MissionRun,
}

impl Player {
    fn start(mission: &'static dyn Mission, started_at_ms: i64) -> Self {
        Self {
            mission,
            started_at_ms,
            run: restore(mission, started_at_ms, Vec::new()),
        }
    }

    /// Joue une action et renvoie ce que l'enregistrement en garde, en forme courte.
    fn play(&mut self, action: &Value) -> Value {
        let before = self.run.events().len();
        let output = match SavedAction::from(action.clone()) {
            SavedAction::Known(RunAction::Cmd { line }) => {
                json!(self.run.execute(&line).expect("ligne finie"))
            }
            SavedAction::Known(RunAction::Hint) => json!(self.run.request_hint()),
            // Seule une sauvegarde relue peut contenir une autre action.
            other => {
                let mut actions = self.run.actions().to_vec();
                actions.push(other);
                self.run = restore(self.mission, self.started_at_ms, actions);
                Value::Null
            }
        };
        let events = self.run.events().get(before..).unwrap_or_default();
        json!({
            "output": output,
            "prompt": self.run.prompt(),
            "events": events,
        })
    }

    /// Partie restaurée depuis son journal, passé par du texte JSON comme dans une vraie sauvegarde.
    fn replay_saved_journal(&self) -> MissionRun {
        let saved = json!(self.run.actions()).to_string();
        let actions = serde_json::from_str(&saved).expect("journal relisible");
        restore(self.mission, self.started_at_ms, actions)
    }
}

/// `actual`, avec la forme courte partout où `expected` l'emploie : seuls les fichiers du corpus en ont une.
fn in_short_form_of(expected: &Value, actual: Value) -> Value {
    match (expected, actual) {
        (Value::Object(short), Value::String(text)) if short.contains_key("fnv1a32") => {
            short_text(&text)
        }
        (Value::Object(short), Value::Array(items)) if short.contains_key("fnv1a32") => {
            short_list(items)
        }
        (Value::Object(expected), Value::Object(fields)) => {
            let fields = fields.into_iter().map(|(key, value)| {
                let value = match expected.get(&key) {
                    Some(expected) => in_short_form_of(expected, value),
                    None => value,
                };
                (key, value)
            });
            Value::Object(fields.collect())
        }
        (Value::Array(expected), Value::Array(items)) => {
            let pairs =
                items
                    .into_iter()
                    .enumerate()
                    .map(|(index, item)| match expected.get(index) {
                        Some(expected) => in_short_form_of(expected, item),
                        None => item,
                    });
            Value::Array(pairs.collect())
        }
        (_, actual) => actual,
    }
}

/// Un refus ne vient qu'après ce que la référence a fait aussi : code 1, et rien de plus que ses événements.
fn refusal_defect(step: &Step, actual: &Value) -> Option<&'static str> {
    if actual["output"]["exitCode"] != 1 {
        return Some("refus sans le code 1");
    }
    let (Value::Array(expected), Value::Array(produced)) = (&step.events, &actual["events"]) else {
        return None;
    };
    let is_prefix =
        produced.len() <= expected.len() && expected.iter().zip(produced).all(|(a, b)| a == b);
    (!is_prefix).then_some("refus après des événements que la référence n'a pas")
}

fn restore(
    mission: &'static dyn Mission,
    started_at_ms: i64,
    actions: Vec<SavedAction>,
) -> MissionRun {
    let transcript = Transcript::recording();
    MissionRun::restore(mission, started_at_ms, actions, transcript, &Unlimited)
        .expect("partie rejouable")
}

/// Message du refus d'une forme pas encore portée : la dernière erreur de la ligne.
fn refusal(actual: &Value) -> Option<String> {
    let message = actual["output"]["stderr"].as_str()?.lines().last()?;
    message.starts_with(UNPORTED).then(|| message.to_owned())
}

/// État final au format du corpus.
fn end_of(run: &MissionRun, has_disks: bool) -> Value {
    let state = json!(run.state());
    let objectives: Vec<Value> = state["objectives"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|o| json!({ "id": o["id"], "done": o["done"], "current": o["current"] }))
        .collect();
    let mut end = json!({
        "done": state["done"],
        "total": state["total"],
        "captured": state["phase"] != "attack",
        "hintsUsed": state["hintsUsed"],
        "paths": state["paths"],
        "objectives": objectives,
        "xp": state["xp"],
        "actions": run.actions(),
    });
    if has_disks {
        end["disks"] = disk_hashes(run.world());
    }
    end
}
