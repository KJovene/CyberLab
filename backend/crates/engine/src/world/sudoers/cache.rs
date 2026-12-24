use std::cell::Cell;
use std::rc::Rc;

use super::parser::{Parsed, Parser};
use super::sources::{Source, SourceReader};
use super::subject::Subject;
use super::{SUDOERS_PATH, Sudoers};
use crate::vfs::Credentials;
use crate::world::{Host, UserDatabase};

/// Utilisateurs dont les règles sont gardées : des `sudo` imbriqués en font alterner plusieurs.
const MAX_KEPT: usize = 8;
/// Place de toutes les règles gardées, en caractères lus. Au-delà, elles sont relues, et comptées, à chaque `sudo`.
const MAX_WEIGHT: u64 = 256 * 1024;

/// Travail compté pour chaque composant d'un chemin parcouru en vain.
const STEP_COST: u64 = 4;

/// Dernières règles lues sur une machine. Celles d'un utilisateur sont gardées tant que rien de ce qui les a décidées n'a
/// changé : son identité, les comptes de la machine, et chaque fichier et dossier lu.
///
/// Une `Cell`, pour les raisons données à [`UserCache`](crate::world::users::UserCache).
#[derive(Default)]
pub(in crate::world) struct SudoersCache(Cell<Vec<Kept>>);

#[derive(Clone)]
struct Kept {
    who: Credentials,
    users: Rc<UserDatabase>,
    sources: Vec<Source>,
    weight: u64,
    sudoers: Rc<Sudoers>,
}

/// Ce que lire les règles a demandé. Les chemins vraiment parcourus sont comptés par le disque.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SudoersReading {
    /// Travail fait, en caractères de texte lus.
    pub(crate) work: u64,
    /// Composants de chemin que le moteur TypeScript parcourt en plus dans les mêmes fichiers.
    pub(crate) repeated_steps: u64,
}

/// Copie qui garde les mêmes règles, sans rien apprendre des demandes que l'autre recevra ensuite.
impl Clone for SudoersCache {
    fn clone(&self) -> Self {
        let kept = self.0.take();
        let copy = kept.iter().map(Kept::separate).collect();
        self.0.set(kept);
        Self(Cell::new(copy))
    }
}

impl SudoersCache {
    /// Règles de `host`, toujours la même machine, pour `who` ; `users` sont ses comptes en ce moment.
    pub(in crate::world) fn read(
        &self,
        host: &Host,
        who: &Credentials,
        users: &Rc<UserDatabase>,
    ) -> (Rc<Sudoers>, SudoersReading) {
        let mut kept = self.0.take();
        kept.retain(|known| Rc::ptr_eq(&known.users, users));
        let mut reading = SudoersReading::default();
        let known = kept.iter().position(|known| known.who == *who);
        let known = known.map(|position| kept.remove(position));
        let known = known.filter(|known| known.is_valid(host, &mut reading));
        let current = known.unwrap_or_else(|| Kept::read(host, who, users, &mut reading));
        let sudoers = Rc::clone(&current.sudoers);
        if current.weight <= MAX_WEIGHT {
            kept.push(current);
        }
        // Les plus anciennes laissent la place.
        while kept.len() > MAX_KEPT || kept.iter().map(|k| k.weight).sum::<u64>() > MAX_WEIGHT {
            kept.remove(0);
        }
        self.0.set(kept);
        (sudoers, reading)
    }
}

impl Kept {
    fn separate(&self) -> Self {
        Self {
            sudoers: Rc::new(Sudoers::clone(&self.sudoers)),
            ..self.clone()
        }
    }

    fn read(
        host: &Host,
        who: &Credentials,
        users: &Rc<UserDatabase>,
        reading: &mut SudoersReading,
    ) -> Self {
        let subject = Subject::new(who, users, host);
        let parser = Parser::new(host.files(), &subject);
        let Parsed {
            sudoers,
            sources,
            weight,
            work,
            repeated_steps,
        } = parser.parse(SUDOERS_PATH);
        reading.work += work;
        reading.repeated_steps = repeated_steps;
        Self {
            who: who.clone(),
            users: Rc::clone(users),
            sources,
            weight,
            sudoers: Rc::new(sudoers),
        }
    }

    /// Vrai si tous les fichiers lus sont les mêmes. Sinon les chemins parcourus pour le savoir ne comptent pas : ils vont
    /// l'être de nouveau pour tout relire.
    fn is_valid(&self, host: &Host, reading: &mut SudoersReading) -> bool {
        let mut reader = SourceReader::new(host.files());
        let start = reader.steps();
        let is_valid = reader.are_unchanged(&self.sources, &mut reading.work);
        if is_valid {
            reading.repeated_steps = reader.repeated_steps;
        } else {
            reading.work += (reader.steps() - start) * STEP_COST;
            host.files().forget_steps_since(start);
        }
        is_valid
    }
}
