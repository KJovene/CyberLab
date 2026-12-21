use async_trait::async_trait;
use thiserror::Error;

use super::TechnicalError;
use crate::domain::{RunCommit, RunKey, SavedState, StoredRun, Timestamp};

/// Parties enregistrées.
#[async_trait]
pub trait RunRepository: Send + Sync {
    async fn find(&self, key: &RunKey) -> Result<Option<StoredRun>, TechnicalError>;

    /// Début de la partie, sans relire son journal.
    async fn started_at(&self, key: &RunKey) -> Result<Option<Timestamp>, TechnicalError>;

    /// Efface la partie, jamais la progression acquise. Sans effet s'il n'y en a pas.
    async fn delete(&self, key: &RunKey) -> Result<(), TechnicalError>;

    /// Enregistre la partie et la progression ensemble, ou rien du tout.
    async fn commit(&self, commit: RunCommit) -> Result<SavedState, CommitError>;
}

#[derive(Debug, Error)]
pub enum CommitError {
    /// La partie n'est plus celle qui a été rejouée.
    #[error("partie recommencée pendant le rejeu")]
    Restarted,
    #[error(transparent)]
    Technical(#[from] TechnicalError),
}
