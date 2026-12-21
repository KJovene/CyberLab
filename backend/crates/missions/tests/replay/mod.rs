//! Rejeu d'une partie enregistrée par le moteur TypeScript, et comparaison. Commun au corpus (`corpus.rs`) et à
//! la comparaison aléatoire (`examples/fuzz.rs`).

use cyberlab_engine::game::{MissionRun, RunAction, SavedAction, Transcript};
use cyberlab_engine::limits::Unlimited;
use cyberlab_engine::mission::Mission;
use serde::Deserialize;
use serde_json::{Value, json};

const UNPORTED: &str = "(CyberLab) pas encore porté";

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
    /// Ligne que le moteur Rust ne sait pas encore exécuter : la suite de la partie n'est pas comparée.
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
        let actual = player.play(&step.action);
        if let Some(message) = refusal(&actual) {
            return match player.refusal_defect(&step.action, &actual) {
                Some(defect) => Verdict::Different(format!("{place} : {defect}")),
                None => Verdict::Refused {
                    line: step.action["line"].to_string(),
                    message,
                },
            };
        }
        let expected =
            json!({ "output": step.output, "prompt": step.prompt, "events": step.events });
        if let Some(difference) = difference(&place, &expected, &actual) {
            return Verdict::Different(difference);
        }
    }
    let end = end_of(&player.run);
    let replayed = player.replay_saved_journal();
    let summary = |run: &MissionRun| json!([run.prompt(), run.events(), end_of(run)]);
    let place = |what: &str| format!("{}, {what}", recording.name);
    let found = difference(&place("état final"), &recording.end, &end).or_else(|| {
        let live = summary(&player.run);
        difference(&place("journal rejoué"), &live, &summary(&replayed))
    });
    found.map_or(Verdict::Same, Verdict::Different)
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

    /// Joue une action et renvoie ce que l'enregistrement en garde.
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
        json!({
            "output": output,
            "prompt": self.run.prompt(),
            "events": self.run.events().get(before..),
        })
    }

    /// Une ligne refusée est journalisée, donne le code 1 et aucun événement.
    fn refusal_defect(&self, action: &Value, actual: &Value) -> Option<&'static str> {
        if json!(self.run.actions().last()) != *action {
            Some("refus non journalisé")
        } else if actual["output"]["exitCode"] != 1 {
            Some("refus sans le code 1")
        } else if actual["events"] != json!([]) {
            Some("refus avec un événement")
        } else {
            None
        }
    }

    /// Partie restaurée depuis son journal, passé par du texte JSON comme dans une vraie sauvegarde.
    fn replay_saved_journal(&self) -> MissionRun {
        let saved = json!(self.run.actions()).to_string();
        let actions = serde_json::from_str(&saved).expect("journal relisible");
        restore(self.mission, self.started_at_ms, actions)
    }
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

fn refusal(actual: &Value) -> Option<String> {
    let message = actual["output"]["stderr"].as_str()?;
    message.starts_with(UNPORTED).then(|| message.to_owned())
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
pub fn difference(place: &str, expected: &Value, actual: &Value) -> Option<String> {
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
