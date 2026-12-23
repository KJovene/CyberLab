use crate::limits::{LimitExceeded, share_of};

/// Quelques secondes au plus pour les textes les plus denses. Une ligne ordinaire, avec ses scripts, atteint d'abord
/// les autres limites, qui sont celles de la référence.
const MAX_WORK: u64 = 4 * 1024 * 1024;
const WORK_LIMIT: LimitExceeded =
    LimitExceeded::new("travail de lecture des scripts d'une ligne", MAX_WORK);
/// Octets de texte parcourus pour une unité.
const BYTES_PER_UNIT: usize = 64;

/// Travail de lecture d'une ligne tapée : texte parcouru, jetons analysés et morceaux de mots relus à chaque
/// exécution. Seul un script répété, dont le texte peut être très long, en approche la limite.
#[derive(Debug, Default)]
pub(super) struct ReadingWork {
    done: u64,
}

impl ReadingWork {
    /// Part de la limite déjà dépensée.
    pub(super) fn share(&self) -> u64 {
        share_of(self.done, MAX_WORK)
    }

    pub(super) fn add(&mut self, units: u64) -> Result<(), LimitExceeded> {
        self.done += units;
        if self.done > MAX_WORK {
            return Err(WORK_LIMIT);
        }
        Ok(())
    }
}

/// Travail de parcourir `text` une fois.
pub(super) fn cost_of_text(text: &str) -> u64 {
    text.len().div_ceil(BYTES_PER_UNIT) as u64
}
