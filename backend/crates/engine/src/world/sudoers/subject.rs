use std::collections::BTreeSet;

use super::syntax::numeric_name;
use crate::text::parse_digits;
use crate::vfs::Credentials;
use crate::world::{Host, UserDatabase};

/// Travail compté pour chaque groupe de la machine, en caractères : son nom est rangé puis cherché.
const GROUP_COST: u64 = 64;

/// L'utilisateur qui lance `sudo` et sa machine, avec tous les noms qui les désignent. Les noms de ses groupes sont
/// cherchés une seule fois : une règle peut en citer des dizaines de milliers.
pub(super) struct Subject<'a> {
    user: &'a str,
    uid: u32,
    groups: BTreeSet<&'a str>,
    machine: [&'a str; 3],
    work: u64,
}

impl<'a> Subject<'a> {
    pub(super) fn new(who: &'a Credentials, users: &'a UserDatabase, host: &'a Host) -> Self {
        let hostname = host.hostname();
        let short_name = hostname.split('.').next().unwrap_or(hostname);
        Self {
            user: who.user(),
            uid: who.uid(),
            groups: users.group_names_of(who),
            machine: [hostname, short_name, host.ip()],
            work: users.group_count() * GROUP_COST,
        }
    }

    /// Travail fait pour chercher ses groupes, en caractères.
    pub(super) fn work(&self) -> u64 {
        self.work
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
                Some(group) => self.groups.contains(group),
                None => numeric_name(name).and_then(parse_digits) == Some(self.uid),
            }
        })
    }
}
