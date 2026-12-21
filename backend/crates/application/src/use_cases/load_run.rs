use std::sync::Arc;

use cyberlab_missions::MissionRegistry;

use super::RunError;
use crate::domain::{RunKey, StoredRun};
use crate::ports::RunRepository;

/// Relit la partie enregistrée d'un joueur.
pub struct LoadRun {
    missions: &'static MissionRegistry,
    runs: Arc<dyn RunRepository>,
}

impl LoadRun {
    pub fn new(missions: &'static MissionRegistry, runs: Arc<dyn RunRepository>) -> Self {
        Self { missions, runs }
    }

    /// `None` si le joueur n'a pas de partie sur cette mission.
    pub async fn execute(&self, key: &RunKey) -> Result<Option<StoredRun>, RunError> {
        if self.missions.get(&key.mission_id).is_none() {
            return Err(RunError::UnknownMission);
        }
        Ok(self.runs.find(key).await?)
    }
}
