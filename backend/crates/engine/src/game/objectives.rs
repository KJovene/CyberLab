use serde::Serialize;

use super::{Mission, Objective};
use crate::events::GameEvent;

/// Avancement dans une mission, déduit des événements de la partie.
#[derive(Clone, Copy)]
pub(super) struct ObjectiveTracker {
    mission: &'static dyn Mission,
}

/// Objectif et son avancement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveState {
    pub id: &'static str,
    pub label: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guide: Option<&'static str>,
    pub done: bool,
    /// Premier objectif qui n'est pas fait : celui que les indices concernent.
    pub current: bool,
}

impl ObjectiveTracker {
    pub(super) fn new(mission: &'static dyn Mission) -> Self {
        Self { mission }
    }

    pub(super) fn states(self, events: &[GameEvent]) -> Vec<ObjectiveState> {
        let mut current_found = false;
        let objectives = self.mission.objectives().iter();
        objectives
            .map(|objective| {
                let done = objective.is_done(events);
                let current = !done && !current_found;
                current_found |= current;
                ObjectiveState {
                    id: objective.id(),
                    label: objective.label(),
                    guide: objective.guide(),
                    done,
                    current,
                }
            })
            .collect()
    }

    /// Premier objectif qui n'est pas fait.
    pub(super) fn current(self, events: &[GameEvent]) -> Option<&'static Objective> {
        let mut objectives = self.mission.objectives().iter();
        objectives.find(|objective| !objective.is_done(events))
    }

    /// Chemins vers le flag déjà suivis.
    pub(super) fn paths_found(self, events: &[GameEvent]) -> Vec<&'static str> {
        let paths = self.mission.paths().iter();
        paths
            .filter(|path| path.is_achieved(events))
            .map(|path| path.id())
            .collect()
    }

    pub(super) fn is_captured(self, events: &[GameEvent]) -> bool {
        events.contains(&GameEvent::FlagSubmitted { correct: true })
    }

    pub(super) fn hints_used(self, events: &[GameEvent]) -> u32 {
        let is_hint = |event: &&GameEvent| matches!(event, GameEvent::HintUsed { .. });
        events.iter().filter(is_hint).count() as u32
    }

    /// Indices déjà donnés pour un objectif.
    pub(super) fn hints_used_for(self, objective: &Objective, events: &[GameEvent]) -> u32 {
        let concerns = |event: &&GameEvent| matches!(event, GameEvent::HintUsed { objective_id, .. } if objective_id == objective.id());
        events.iter().filter(concerns).count() as u32
    }
}
