use cyberlab_engine::game::{CapturedRun, MissionProgress, SavedAction, ScoringRules};

use super::{Timestamp, UserId};

/// Une partie par joueur et par mission.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct RunKey {
    pub user_id: UserId,
    pub mission_id: String,
}

/// Partie relue de la base.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredRun {
    pub started_at: Timestamp,
    /// `None` si le journal est illisible : la partie est signalée comme telle, jamais présentée comme vide.
    pub actions: Option<Vec<SavedAction>>,
}

/// Résultat d'une partie, calculé par le serveur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunScore {
    /// Objectifs remplis, sur `total`.
    pub done: u32,
    pub total: u32,
    pub captured: bool,
    pub hints_used: u32,
}

/// Partie vérifiée, à enregistrer avec ce qu'elle rapporte.
#[derive(Debug, Clone)]
pub struct RunCommit {
    pub key: RunKey,
    /// Début de la partie enregistrée quand le rejeu a commencé ; `None` s'il n'y en avait pas. S'il a changé
    /// depuis, la partie a été recommencée.
    pub expected_start: Option<Timestamp>,
    pub started_at: Timestamp,
    pub updated_at: Timestamp,
    pub actions: Vec<SavedAction>,
    pub score: RunScore,
    /// `None` tant que le flag n'est pas validé.
    pub captured_run: Option<CapturedRun>,
    pub rules: ScoringRules,
}

impl RunCommit {
    /// Progression à enregistrer, à partir de celle déjà acquise ; `None` si la partie n'y change rien.
    pub fn new_progress(&self, acquired: Option<&MissionProgress>) -> Option<MissionProgress> {
        let run = self.captured_run.as_ref()?;
        Some(self.rules.merge(acquired, run))
    }
}

/// Ce que la base contient après une sauvegarde.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SavedState {
    /// `None` si la mission n'a jamais été réussie.
    pub progress: Option<MissionProgress>,
}
