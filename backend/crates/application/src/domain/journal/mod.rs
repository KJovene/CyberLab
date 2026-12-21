//! Journal d'une partie envoyé par un navigateur : seule donnée acceptée de lui, tout le reste est recalculé.

mod net_call;
mod raw_list;
mod rules;
mod script_path;
#[cfg(test)]
mod tests;

use cyberlab_engine::game::SavedAction;
use serde_json::json;
use thiserror::Error;

use raw_list::RawList;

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

    /// Lit une liste d'actions, déjà passée par `lenient_json::repair`. Rien n'est construit au-delà de ce que les
    /// limites autorisent : un texte hostile de 16 Mo ne coûte guère plus que sa propre taille.
    pub fn read(json: &str) -> Result<Self, JournalError> {
        let list: RawList = serde_json::from_str(json).map_err(|_| JournalError::InvalidAction)?;
        if list.length > Self::MAX_ACTIONS {
            return Err(JournalError::TooManyActions);
        }
        let mut totals = rules::RunTotals::default();
        let actions = list.first.iter().map(|action| totals.read(action.get()));
        let actions: Option<Vec<SavedAction>> = actions.collect();
        actions.map(Self).ok_or(JournalError::InvalidAction)
    }

    /// Ce que le rejeu a besoin de connaître : d'une action étrangère, il ne lit que le type.
    pub fn for_replay(&self) -> Vec<SavedAction> {
        let actions = self.0.iter().map(|action| match action {
            SavedAction::Known(_) => action.clone(),
            SavedAction::Foreign(value) => SavedAction::Foreign(json!({ "type": value["type"] })),
        });
        actions.collect()
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn into_actions(self) -> Vec<SavedAction> {
        self.0
    }
}
