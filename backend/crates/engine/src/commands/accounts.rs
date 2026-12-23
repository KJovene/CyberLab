//! Comptes et règles de la machine, lus par une commande.
//!
//! Le moteur TypeScript relit `/etc/passwd` et `/etc/group` à chaque recherche, et les chemins parcourus entament le travail
//! de la ligne. Ici, ils sont lus une fois ; les autres lectures sont seulement comptées.

use std::rc::Rc;

use super::CommandContext;
use crate::limits::Interruption;
use crate::vfs::Credentials;
use crate::world::{Sudoers, UserDatabase};

/// Travail compté pour chaque composant d'un chemin parcouru, en caractères.
const STEP_COST: u64 = 4;
/// Travail compté pour chaque groupe d'un utilisateur, copié dans son identité.
const GROUP_COST: u64 = 2;

/// Comptes lus une fois, et composants de chemin parcourus pour cela.
pub(super) struct ReadAccounts {
    pub(super) users: Rc<UserDatabase>,
    steps: u64,
}

impl CommandContext<'_> {
    pub(super) fn read_accounts(&mut self) -> Result<ReadAccounts, Interruption> {
        let start = self.files().steps();
        let (users, work) = self.host().users_and_work();
        let steps = self.files().steps() - start;
        self.charge_walk(start)?;
        self.charge_uncounted(work)?;
        Ok(ReadAccounts { users, steps })
    }

    /// Compte `times` lectures de plus des mêmes comptes.
    pub(super) fn count_rereads(&self, accounts: &ReadAccounts, times: u64) {
        self.files().count_steps(accounts.steps * times);
    }

    /// Identité d'un utilisateur de la machine. Un compte trouvé est relu pour chercher ses groupes.
    pub(super) fn find_credentials(
        &mut self,
        name: &str,
        accounts: &ReadAccounts,
    ) -> Result<Option<Credentials>, Interruption> {
        if accounts.users.find_user(name).is_some() {
            self.count_rereads(accounts, 1);
        }
        let found = accounts.users.credentials_of(name);
        let groups = found.as_ref().map_or(0, |found| found.groups().len());
        self.charge_uncounted(groups as u64 * GROUP_COST)?;
        Ok(found)
    }

    /// Règles de `sudo` pour l'utilisateur de la commande.
    pub(super) fn read_sudoers(
        &mut self,
        accounts: &ReadAccounts,
    ) -> Result<Rc<Sudoers>, Interruption> {
        let start = self.files().steps();
        let (sudoers, reading) = self.host().sudoers(self.credentials(), &accounts.users);
        self.charge_walk(start)?;
        self.charge_uncounted(reading.work)?;
        self.files().count_steps(reading.repeated_steps);
        self.count_rereads(accounts, sudoers.group_searches());
        Ok(sudoers)
    }

    /// Compte les chemins parcourus depuis que le disque en était à `start` : voir [`Self::charge_uncounted`].
    pub(super) fn charge_walk(&mut self, start: u64) -> Result<(), Interruption> {
        let walked = self.files().steps() - start;
        self.charge_uncounted(walked * STEP_COST)
    }
}
