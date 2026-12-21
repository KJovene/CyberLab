use async_trait::async_trait;
use cyberlab_engine::game::{CapturedRun, SavedAction};
use thiserror::Error;

use super::TechnicalError;
use crate::domain::{RunScore, Timestamp};

/// Rejoue une partie avec le moteur, à l'écart du reste du serveur et dans un temps limité.
#[async_trait]
pub trait ReplayRunner: Send + Sync {
    async fn replay(&self, input: ReplayInput) -> Result<ReplayOutcome, ReplayFailure>;
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReplayInput {
    pub mission_id: String,
    pub started_at: Timestamp,
    pub actions: Vec<SavedAction>,
}

/// Ce que le moteur a calculé.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplayOutcome {
    pub score: RunScore,
    /// `None` tant que le flag n'est pas validé.
    pub captured_run: Option<CapturedRun>,
}

#[derive(Debug, Error)]
pub enum ReplayFailure {
    /// Partie trop longue à rejouer.
    #[error("temps de rejeu dépassé")]
    TooCostly,
    /// Le moteur s'est arrêté sur une erreur interne : un nouvel essai échouerait de même.
    #[error("moteur arrêté pendant le rejeu")]
    Crashed,
    /// Trop de parties attendent déjà.
    #[error("trop de rejeux en attente")]
    Busy,
    #[error(transparent)]
    Technical(#[from] TechnicalError),
}
