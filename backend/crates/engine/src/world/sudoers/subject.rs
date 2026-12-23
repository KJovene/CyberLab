use std::cell::Cell;

use super::syntax::numeric_name;
use crate::text::parse_digits;
use crate::vfs::Credentials;
use crate::world::{Host, UserDatabase};

/// L'utilisateur qui lance `sudo` et sa machine, avec tous les noms qui les désignent.
pub(super) struct Subject<'a> {
    pub(super) user: &'a str,
    uid: u32,
    /// Numéros de ses groupes, triés : une règle peut citer des dizaines de milliers de groupes.
    gids: Vec<u32>,
    users: &'a UserDatabase,
    /// Nom complet, nom court et adresse.
    machine: [&'a str; 3],
    group_searches: Cell<u64>,
}

impl<'a> Subject<'a> {
    pub(super) fn new(who: &'a Credentials, users: &'a UserDatabase, host: &'a Host) -> Self {
        let hostname = host.hostname();
        let short_name = hostname.split('.').next().unwrap_or(hostname);
        let mut gids: Vec<u32> = who.groups().iter().copied().chain([who.gid()]).collect();
        gids.sort_unstable();
        Self {
            user: who.user(),
            uid: who.uid(),
            gids,
            users,
            machine: [hostname, short_name, host.ip()],
            group_searches: Cell::new(0),
        }
    }

    pub(super) fn short_machine_name(&self) -> &str {
        self.machine[1]
    }

    /// Groupes cherchés jusqu'ici par leur nom : le moteur TypeScript relit les comptes à chacun.
    pub(super) fn group_searches(&self) -> u64 {
        self.group_searches.get()
    }

    /// Vrai si l'un des noms désigne la machine : son nom, complet ou court, son adresse ou `ALL`.
    pub(super) fn is_on(&self, machines: &[String]) -> bool {
        let is_this = |name: &String| name == "ALL" || self.machine.contains(&name.as_str());
        machines.iter().any(is_this)
    }

    /// Vrai si l'un des noms désigne l'utilisateur : son nom, `%groupe`, `#uid` ou `ALL`.
    pub(super) fn is_among(&self, names: &[String]) -> bool {
        names.iter().any(|name| {
            if name == "ALL" || name == self.user {
                return true;
            }
            match name.strip_prefix('%') {
                Some(group) => self.belongs_to(group),
                None => numeric_name(name).and_then(parse_digits) == Some(self.uid),
            }
        })
    }

    /// De deux groupes du même nom, seul le premier compte.
    fn belongs_to(&self, group: &str) -> bool {
        self.group_searches.set(self.group_searches.get() + 1);
        let group = self.users.find_group(group);
        group.is_some_and(|group| self.gids.binary_search(&group.gid()).is_ok())
    }
}
