//! Règles de `sudo` : le contenu de `/etc/sudoers` et des fichiers qu'il inclut.
//!
//! Les alias et les autres formes non simulées écartent leur règle, avec un message. Une règle écartée ne doit jamais
//! élargir ce qui est permis : si elle pouvait restreindre quelqu'un, `sudo` lui est refusé.

mod commands;
mod entry;
mod parser;
mod syntax;
#[cfg(test)]
mod tests;

pub use entry::SudoEntry;

use std::collections::BTreeSet;

use super::{Host, UserDatabase};
use crate::text::parse_digits;
use crate::vfs::Credentials;
use entry::Invocation;
use parser::Parser;
use syntax::numeric_name;

pub(super) const SUDOERS_PATH: &str = "/etc/sudoers";

/// Règles de `sudo` d'une machine, au moment où on les lit.
#[derive(Debug)]
pub struct Sudoers {
    contents: Contents,
    users: UserDatabase,
    /// Noms et adresse par lesquels une règle peut désigner la machine.
    machine_names: Vec<String>,
}

/// Ce que disent les fichiers, avant de savoir qui demande.
#[derive(Debug, Default)]
struct Contents {
    defaults: Vec<String>,
    rules: Vec<SudoRule>,
    ignored: Vec<String>,
    blocking: Vec<BlockingRule>,
}

/// Règle `utilisateurs machines = commandes`.
#[derive(Debug)]
pub struct SudoRule {
    who: Vec<String>,
    machines: Vec<String>,
    entries: Vec<SudoEntry>,
}

/// Règle écartée qui pouvait interdire une commande.
#[derive(Debug)]
struct BlockingRule {
    /// Ceux qu'elle visait ; `None` : peut-être tout le monde.
    who: Option<Vec<String>>,
    reason: String,
}

impl Sudoers {
    /// Lit les règles d'une machine ; sans `/etc/sudoers`, il n'y en a aucune.
    pub fn read(host: &Host) -> Self {
        let hostname = host.hostname();
        let short_name = hostname.split('.').next().unwrap_or(hostname);
        Self {
            contents: Parser::new(host.files()).parse(SUDOERS_PATH),
            users: host.users(),
            machine_names: [hostname, short_name, host.ip()].map(str::to_owned).into(),
        }
    }

    /// Options `Defaults`, telles que les affiche `sudo -l`.
    pub fn defaults(&self) -> &[String] {
        &self.contents.defaults
    }

    /// Règles écartées sans danger, à annoncer : `fichier, ligne N : raison`, sans répétition.
    pub fn ignored(&self) -> Vec<&str> {
        without_repetition(self.contents.ignored.iter().map(String::as_str))
    }

    /// Règles écartées qui pouvaient restreindre `who`, sans répétition. S'il y en a une, `sudo` lui est refusé.
    pub fn blockers_for(&self, who: &Credentials) -> Vec<&str> {
        let blocking = self.contents.blocking.iter().filter(|rule| {
            let targets = rule.who.as_ref();
            targets.is_none_or(|names| self.designates(names, who))
        });
        without_repetition(blocking.map(|rule| rule.reason.as_str()))
    }

    /// Règles qui s'appliquent à `who` sur cette machine, dans l'ordre des fichiers.
    pub fn rules_for(&self, who: &Credentials) -> impl Iterator<Item = &SudoRule> {
        self.contents.rules.iter().filter(move |rule| {
            let names_machine = |name| name == "ALL" || self.machine_names.contains(name);
            rule.machines.iter().any(names_machine) && self.designates(&rule.who, who)
        })
    }

    /// Entrée qui permet à `who` de lancer `argv` en tant que `target` ; `None` si c'est interdit. La dernière entrée
    /// qui correspond l'emporte. `argv` commence par le nom de la commande, sans son dossier.
    ///
    /// Ne tient pas compte des règles écartées : voir [`Sudoers::blockers_for`].
    pub fn allows(&self, who: &Credentials, argv: &[String], target: &str) -> Option<&SudoEntry> {
        let invocation = Invocation::new(argv, target)?;
        self.rules_for(who)
            .flat_map(SudoRule::entries)
            .filter(|entry| entry.matches(&invocation))
            .last()
            .filter(|entry| !entry.is_negated())
    }

    /// Vrai si l'un des noms désigne `who` : son nom, `%groupe`, `#uid` ou `ALL`.
    fn designates(&self, names: &[String], who: &Credentials) -> bool {
        names.iter().any(|name| {
            if name == "ALL" || name == who.user() {
                return true;
            }
            if let Some(group) = name.strip_prefix('%') {
                let group = self.users.find_group(group);
                return group.is_some_and(|group| who.belongs_to(group.gid()));
            }
            numeric_name(name).and_then(parse_digits) == Some(who.uid())
        })
    }
}

impl SudoRule {
    pub fn entries(&self) -> &[SudoEntry] {
        &self.entries
    }
}

fn without_repetition<'a>(messages: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
    let mut seen = BTreeSet::new();
    messages.filter(|message| seen.insert(*message)).collect()
}
