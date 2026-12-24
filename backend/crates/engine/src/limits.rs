//! Ce qui limite une ligne en cours d'exécution : le temps d'un rejeu et le travail accordé à la ligne.

use thiserror::Error;

use crate::events::EventLog;
use crate::world::{HostId, World};

pub(crate) mod cost;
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
/// Caractères que les commandes d'une ligne peuvent lire ou écrire sans que le moteur TypeScript les compte : voir
/// [`LineWork::charge_uncounted`]. Environ deux secondes de travail dans un navigateur, et plusieurs fois ce que font les
/// 10 000 commandes d'un script ordinaire.
const MAX_UNCOUNTED_WORK: u64 = 128 * 1024 * 1024;
/// Ce même travail entre deux vérifications du budget qu'il demande : une vingtaine de millisecondes.
const CHECKED_WORK: u64 = 1024 * 1024;
/// Limite entière d'un budget, en parts : voir [`share_of`].
const WHOLE_SHARE: u64 = 1_000;
/// Parts que la lecture des scripts et le travail non compté d'une ligne peuvent dépenser ensemble. Chacun suffit déjà à
/// occuper le navigateur plus d'une seconde ; les autres budgets ne durent que quelques dixièmes de seconde.
const MAX_SHARES: u64 = 1_250;
/// Niveaux d'exécution de toute sorte : bien moins que ce que la pile permet, au navigateur comme sur le serveur.
const MAX_NESTING: u64 = 64;
const NESTING_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)",
    MAX_NESTING,
);

/// Part d'un budget déjà dépensée, en millièmes de sa limite.
pub(crate) fn share_of(done: u64, maximum: u64) -> u64 {
    done.saturating_mul(WHOLE_SHARE) / maximum
}

/// Temps accordé à une ligne tapée ou à un rejeu. Le moteur ne lit pas l'heure : celui qui les lance la mesure.
pub trait Budget {
    fn exhausted(&self) -> bool;

    /// Interrompt la ligne ou le rejeu si son temps est écoulé.
    fn check(&self) -> Result<(), Interruption> {
        if self.exhausted() {
            Err(Interruption::Budget)
        } else {
            Ok(())
        }
    }
}

/// Aucune limite, pour le joueur qui rouvre sa partie.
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
    /// Travail que la référence ne compte pas, en caractères.
    uncounted: u64,
    /// Ce qu'il était à la dernière vérification du budget qu'il a demandée.
    checked: u64,
    /// Ce qu'il peut atteindre : moins que sa propre limite quand la lecture des scripts a déjà pris sa part.
    allowed: u64,
}

impl LineWork {
    /// Travail d'une ligne qui commence.
    pub(crate) fn new(events: &EventLog) -> Self {
        Self {
            left: MAX_LINE_WORK,
            counted_events: events.all().len() as u64,
            counted_steps: None,
            uncounted: 0,
            checked: 0,
            allowed: MAX_UNCOUNTED_WORK,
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
    /// s'il y en a trop. Il a sa propre limite : celle de la référence n'avance pas, et une ligne qui l'a épuisée continue
    /// comme chez elle.
    pub(crate) fn charge_uncounted(&mut self, characters: u64) -> Result<(), Interruption> {
        self.note_uncounted(characters);
        self.check_uncounted()
    }

    /// Compte ce même travail sans rien arrêter : la ligne s'arrêtera entre deux commandes.
    pub(crate) fn note_uncounted(&mut self, characters: u64) {
        self.uncounted = self.uncounted.saturating_add(characters);
    }

    /// Vrai quand assez de ce travail s'est fait depuis la dernière fois pour vérifier de nouveau le budget.
    pub(crate) fn is_check_due(&mut self) -> bool {
        let is_due = self.uncounted - self.checked >= CHECKED_WORK;
        if is_due {
            self.checked = self.uncounted;
        }
        is_due
    }

    /// Note la part `reading` de la lecture des scripts déjà dépensée : elle réduit ce que ce travail peut atteindre, dès
    /// la commande suivante.
    pub(crate) fn share_with_reading(&mut self, reading: u64) {
        let shares = MAX_SHARES.saturating_sub(reading).min(WHOLE_SHARE);
        self.allowed = MAX_UNCOUNTED_WORK * shares / WHOLE_SHARE;
    }

    /// Arrête la ligne si elle a trop fait de ce travail, seul ou ajouté à la lecture des scripts.
    pub(crate) fn check_uncounted(&self) -> Result<(), Interruption> {
        if self.uncounted > self.allowed {
            return Err(Interruption::WorkExhausted);
        }
        Ok(())
    }

    /// Caractères que la ligne peut encore traiter sans que la référence les compte.
    pub(crate) fn uncounted_left(&self) -> u64 {
        self.allowed.saturating_sub(self.uncounted)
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
