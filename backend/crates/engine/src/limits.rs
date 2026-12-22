//! Ce qui limite une ligne en cours d'exécution : le temps d'un rejeu et le travail accordé à la ligne.

use thiserror::Error;

use crate::events::EventLog;
use crate::world::{HostId, World};

#[cfg(test)]
mod tests;

/// Sortie d'une commande, en caractères : le shell coupe la suite.
pub(crate) const MAX_OUTPUT_LENGTH: u64 = 1024 * 1024;
/// Travail d'une ligne tapée, partagé par toutes les commandes qu'elle lance.
pub(crate) const MAX_LINE_WORK: i64 = 100_000;
/// Composants de chemin parcourus pour une unité de travail.
const STEPS_PER_UNIT: u64 = 64;
/// Caractères de texte lus ou écrits pour une unité de travail.
pub(crate) const CHARACTERS_PER_UNIT: u64 = 256;
/// Caractères gardés de la commande d'un processus que le joueur lance : les programmes simulés en ont bien moins.
pub(crate) const MAX_COMMAND_TEXT: u64 = 4_096;
/// Caractères d'une tranche de travail que le moteur TypeScript ne compte pas : voir [`LineWork::charge_uncounted`].
const UNCOUNTED_SLICE: u64 = 8_192;
/// Caractères que les travaux plus petits qu'une tranche peuvent faire en tout sur une ligne : bien plus que les 10 000
/// commandes d'un script ordinaire.
const MAX_SMALL_WORK: u64 = 64 * 1024 * 1024;
/// Composants de chemin d'un parcours que [`LineWork::charge_walk`] compte.
const LONG_WALK: u64 = 1_024;
/// Niveaux d'exécution de toute sorte : bien moins que ce que la pile permet, au navigateur comme sur le serveur.
const MAX_NESTING: u64 = 64;
const NESTING_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)",
    MAX_NESTING,
);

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
    /// Le shell affiche le message et abandonne la ligne : elle ne sort jamais de lui. Les suivantes non plus.
    #[error(transparent)]
    Limit(#[from] LimitExceeded),
    /// Le travail de la ligne est épuisé.
    #[error("{}", work_notice("bash"))]
    WorkExhausted,
    /// Commande de CyberLab que ce moteur ne sait pas encore exécuter.
    #[error("(CyberLab) pas encore porté : la commande « {0} »")]
    Unported(&'static str),
}

/// Niveau d'exécution d'une commande : ce qui en contient ou en lance d'autres en ajoute un.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Nesting(u64);

impl Nesting {
    pub(crate) fn deeper(self) -> Result<Self, LimitExceeded> {
        if self.0 >= MAX_NESTING {
            return Err(NESTING_LIMIT);
        }
        Ok(Self(self.0 + 1))
    }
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
    /// Caractères des travaux trop petits pour être comptés.
    small_work: u64,
}

impl LineWork {
    /// Travail d'une ligne qui commence.
    pub(crate) fn new(events: &EventLog) -> Self {
        Self {
            left: MAX_LINE_WORK,
            counted_events: events.all().len() as u64,
            counted_steps: None,
            small_work: 0,
        }
    }

    /// Compte `units` unités sans rien arrêter : la prochaine dépense en tiendra compte.
    pub(crate) fn charge(&mut self, units: u64) {
        self.left = self.left.saturating_sub_unsigned(units);
    }

    /// Compte la lecture d'un texte de `characters` caractères, sans rien arrêter.
    pub(crate) fn charge_text(&mut self, characters: u64) {
        self.charge(characters / CHARACTERS_PER_UNIT);
    }

    /// Compte un travail sur `characters` caractères que le moteur TypeScript fait sans le compter, et arrête la ligne
    /// s'il la mène à sa limite. Il ne compte que par grandes tranches : un travail ordinaire ne coûte rien, et les lignes
    /// ordinaires s'arrêtent exactement au même endroit que dans la référence. Les petits travaux n'ont qu'un maximum.
    pub(crate) fn charge_uncounted(&mut self, characters: u64) -> Result<(), Interruption> {
        let slices = characters / UNCOUNTED_SLICE;
        if slices == 0 {
            self.small_work += characters;
        } else {
            self.charge_text(slices * UNCOUNTED_SLICE);
        }
        if self.left < 0 || self.small_work > MAX_SMALL_WORK {
            return Err(Interruption::WorkExhausted);
        }
        Ok(())
    }

    /// Compte les chemins parcourus sur `host` depuis `start` (voir [`Vfs::steps`](crate::vfs::Vfs::steps)), et arrête la
    /// ligne s'ils la mènent à sa limite. Sans cela, ceux d'une ligne qui n'a encore rien dépensé ne comptent pas. Comme
    /// pour [`LineWork::charge_uncounted`], un parcours ordinaire ne change rien.
    pub(crate) fn charge_walk(
        &mut self,
        start: u64,
        events: &EventLog,
        world: &World,
        host: HostId,
    ) -> Result<(), Interruption> {
        if world.host(host).files().steps() - start < LONG_WALK {
            return Ok(());
        }
        if !matches!(self.counted_steps, Some((known, _)) if known == host) {
            self.counted_steps = Some((host, start));
        }
        if self.spend(0, events, world, host) {
            Ok(())
        } else {
            Err(Interruption::WorkExhausted)
        }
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
