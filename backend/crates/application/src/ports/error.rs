use std::error::Error;

use thiserror::Error;

/// Panne extérieure au jeu (base, hasard, fil d'exécution…) : le joueur n'y peut rien.
#[derive(Debug, Error)]
#[error("{context} : {source}")]
pub struct TechnicalError {
    context: &'static str,
    source: Box<dyn Error + Send + Sync>,
}

impl TechnicalError {
    /// `context` : ce qui était tenté.
    pub fn new(context: &'static str, source: impl Into<Box<dyn Error + Send + Sync>>) -> Self {
        Self {
            context,
            source: source.into(),
        }
    }
}
