//! Journal d'une partie envoyé par un navigateur : seule donnée acceptée de lui, tout le reste est recalculé.

mod net_call;
mod rules;
mod script_path;
#[cfg(test)]
mod tests;

use cyberlab_engine::game::SavedAction;
use thiserror::Error;

/// Journal dont toutes les actions respectent les limites du jeu.
#[derive(Debug, Clone, PartialEq)]
pub struct RunJournal(Vec<SavedAction>);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum JournalError {
    #[error("plus de {} actions", RunJournal::MAX_ACTIONS)]
    TooManyActions,
    #[error("action invalide")]
    InvalidAction,
}

impl RunJournal {
    pub const MAX_ACTIONS: usize = 2_000;

    /// Taille maximale, en octets, du JSON d'une sauvegarde (`{"actions":[…]}`). Aucun journal valable ne la
    /// dépasse, même écrit avec le plus d'échappements possible.
    pub const MAX_JSON_BYTES: usize = rules::MAX_JSON_BYTES;

    pub fn new(actions: Vec<SavedAction>) -> Result<Self, JournalError> {
        if actions.len() > Self::MAX_ACTIONS {
            return Err(JournalError::TooManyActions);
        }
        if rules::are_valid(&actions) {
            Ok(Self(actions))
        } else {
            Err(JournalError::InvalidAction)
        }
    }

    pub fn into_actions(self) -> Vec<SavedAction> {
        self.0
    }
}
