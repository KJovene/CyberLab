use std::sync::Arc;

use cyberlab_missions::MissionRegistry;

use super::RunError;
use crate::domain::RunKey;
use crate::ports::RunRepository;

/// Efface la partie d'un joueur pour qu'il la recommence. Sa progression est gardée.
pub struct ResetRun {
    missions: &'static MissionRegistry,
    runs: Arc<dyn RunRepository>,
}

impl ResetRun {
    pub fn new(missions: &'static MissionRegistry, runs: Arc<dyn RunRepository>) -> Self {
        Self { missions, runs }
    }

    pub async fn execute(&self, key: &RunKey) -> Result<(), RunError> {
        if self.missions.get(&key.mission_id).is_none() {
            return Err(RunError::UnknownMission);
        }
        Ok(self.runs.delete(key).await?)
    }
}
