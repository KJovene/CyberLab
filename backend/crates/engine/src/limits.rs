//! Ce qui limite une ligne en cours d'exécution : le temps d'un rejeu et le travail accordé à la ligne.

use thiserror::Error;

use crate::events::EventLog;
use crate::world::{HostId, World};

/// Sortie d'une commande, en caractères : le shell coupe la suite.
pub(crate) const MAX_OUTPUT_LENGTH: u64 = 1024 * 1024;
/// Travail d'une ligne tapée, partagé par toutes les commandes qu'elle lance.
pub(crate) const MAX_LINE_WORK: i64 = 100_000;
/// Composants de chemin parcourus pour une unité de travail.
const STEPS_PER_UNIT: u64 = 64;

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

/// Limite du simulateur dépassée. Le nombre fait partie du message : le joueur sait quoi réduire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("bash: (CyberLab) {what} limité à {maximum}")]
pub struct LimitExceeded {
    what: &'static str,
    maximum: u64,
}

impl LimitExceeded {
    pub(crate) const fn new(what: &'static str, maximum: u64) -> Self {
        Self { what, maximum }
    }
}

/// Raison d'abandonner une ligne au milieu d'une commande. Elle remonte par `?` jusqu'à celui qui sait la traiter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum Interruption {
    #[error("Budget de rejeu dépassé.")]
    Budget,
    /// Le shell affiche le message et abandonne la ligne : elle ne sort jamais de lui.
    #[error(transparent)]
    Limit(#[from] LimitExceeded),
}

/// Travail fait par une ligne tapée, toutes commandes comprises : ce que chacune déclare, les événements gardés et les
/// chemins parcourus. Le compte est celui du moteur TypeScript.
#[derive(Debug)]
pub(crate) struct LineWork {
    left: i64,
    /// Événements du journal déjà comptés.
    counted_events: u64,
    /// Composants de chemin déjà comptés, et la machine où ils l'ont été.
    counted_steps: Option<(HostId, u64)>,
}

impl LineWork {
    /// Travail d'une ligne qui commence.
    pub(crate) fn new(events: &EventLog) -> Self {
        Self {
            left: MAX_LINE_WORK,
            counted_events: events.all().len() as u64,
            counted_steps: None,
        }
    }

    /// Compte `units` unités sans rien arrêter : la prochaine dépense en tiendra compte.
    pub(crate) fn charge(&mut self, units: u64) {
        self.left = self.left.saturating_sub_unsigned(units);
    }

    /// Dépense `units` unités, et ce que la ligne a fait depuis la dernière dépense ; faux quand il ne reste rien.
    pub(crate) fn spend(
        &mut self,
        units: u64,
        events: &EventLog,
        world: &World,
        host: HostId,
    ) -> bool {
        let steps = world.host(host).files().steps();
        let counted = match self.counted_steps {
            Some((known, counted)) if known == host => counted,
            _ => steps,
        };
        let walked = steps - counted;
        self.counted_steps = Some((host, steps - walked % STEPS_PER_UNIT));

        let kept = events.all().len() as u64;
        let emitted = kept - self.counted_events;
        self.counted_events = kept;

        let spent = units + emitted + walked / STEPS_PER_UNIT;
        self.left = self.left.saturating_sub_unsigned(spent);
        self.left >= 0
    }
}

/// Message d'une commande arrêtée faute de travail restant sur la ligne.
pub(crate) fn work_notice(command: &str) -> String {
    format!(
        "{command}: (CyberLab) arrêt : plus de {MAX_LINE_WORK} fichiers parcourus ou commandes lancées sur cette ligne."
    )
}
