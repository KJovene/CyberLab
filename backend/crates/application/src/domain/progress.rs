use cyberlab_engine::game::MissionProgress;

use super::{RunScore, Timestamp};

/// Ce que la base sait d'un joueur sur une mission.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MissionRecord {
    /// Résultat de la partie enregistrée et date de sa dernière sauvegarde.
    pub run: Option<(RunScore, Timestamp)>,
    pub completed: Option<CompletedMission>,
}

/// Mission réussie au moins une fois. Recommencer la partie n'y change rien.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletedMission {
    pub first_completed_at: Timestamp,
    pub progress: MissionProgress,
}
