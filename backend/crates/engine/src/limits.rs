//! Ce qui limite une ligne en cours d'exécution : le temps d'un rejeu et le travail accordé à la ligne.

use std::cell::Cell;

use thiserror::Error;

/// Travail d'une ligne tapée, partagé par toutes les commandes qu'elle lance.
const MAX_LINE_WORK: i64 = 100_000;
/// Caractères de texte lus ou écrits pour une unité de travail.
const CHARACTERS_PER_UNIT: u64 = 256;

/// Temps accordé à un rejeu. Le moteur ne lit pas l'heure : celui qui lance le rejeu la mesure.
pub trait Budget {
    fn exhausted(&self) -> bool;

    /// Interrompt le rejeu si son temps est écoulé.
    fn check(&self) -> Result<(), Interruption> {
        if self.exhausted() {
            Err(Interruption::Budget)
        } else {
            Ok(())
        }
    }
}

/// Rejeu sans limite, pour le joueur qui rouvre sa partie.
#[derive(Debug, Clone, Copy)]
pub struct Unlimited;

impl Budget for Unlimited {
    fn exhausted(&self) -> bool {
        false
    }
}

/// Raison d'abandonner une ligne au milieu d'une commande. Elle remonte par `?` jusqu'à celui qui sait la traiter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum Interruption {
    #[error("Budget de rejeu dépassé.")]
    Budget,
}

/// Limites d'une ligne tapée, communes à toutes les commandes qu'elle lance.
pub(crate) struct LineLimits<'a> {
    budget: &'a dyn Budget,
    work_left: Cell<i64>,
}

impl<'a> LineLimits<'a> {
    pub(crate) fn new(budget: &'a dyn Budget) -> Self {
        Self {
            budget,
            work_left: Cell::new(MAX_LINE_WORK),
        }
    }

    /// À appeler dans toute boucle dont le joueur choisit la longueur. Sans effet en jeu.
    pub(crate) fn check_budget(&self) -> Result<(), Interruption> {
        self.budget.check()
    }

    /// Compte le travail de `characters` caractères lus ou écrits ; faux quand celui de la ligne est épuisé. La
    /// commande s'arrête alors avec un message, en jeu comme au rejeu.
    pub(crate) fn spend_text_work(&self, characters: u64) -> bool {
        let units = 1 + characters / CHARACTERS_PER_UNIT;
        let left = self.work_left.get().saturating_sub_unsigned(units);
        self.work_left.set(left);
        left >= 0
    }
}
