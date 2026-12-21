use serde::Serialize;

use super::Mission;
use super::objectives::ObjectiveTracker;
use crate::events::{EventLog, GameEvent};
use crate::text::trim;

/// Règles de la partie offertes aux commandes : juger un flag, donner un indice.
#[derive(Clone, Copy)]
pub struct Game {
    mission: &'static dyn Mission,
    objectives: ObjectiveTracker,
}

/// Indice sur l'objectif en cours.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Hint {
    objective_label: &'static str,
    level: u8,
    text: &'static str,
}

impl Game {
    pub fn new(mission: &'static dyn Mission) -> Self {
        Self {
            mission,
            objectives: ObjectiveTracker::new(mission),
        }
    }

    /// Juge un flag, blancs autour ignorés, et note l'essai.
    pub fn submit_flag(&self, flag: &str, events: &mut EventLog) -> bool {
        let correct = trim(flag) == self.mission.flag();
        events.emit(GameEvent::FlagSubmitted { correct });
        correct
    }

    /// Donne l'indice suivant de l'objectif en cours et le note ; le troisième se répète. `None` si tous les
    /// objectifs sont remplis.
    pub fn request_hint(&self, events: &mut EventLog) -> Option<Hint> {
        let objective = self.objectives.current(events.all())?;
        let used = self.objectives.hints_used_for(objective, events.all());
        let (level, text) = match (used, objective.hints()) {
            (0, [first, _, _]) => (1, first),
            (1, [_, second, _]) => (2, second),
            (_, [_, _, third]) => (3, third),
        };
        events.emit(GameEvent::HintUsed {
            objective_id: objective.id().to_owned(),
            level,
        });
        Some(Hint {
            objective_label: objective.label(),
            level,
            text,
        })
    }
}

impl Hint {
    pub fn objective_label(&self) -> &'static str {
        self.objective_label
    }

    /// De 1 (vague) à 3 (précis).
    pub fn level(&self) -> u8 {
        self.level
    }

    pub fn text(&self) -> &'static str {
        self.text
    }
}
