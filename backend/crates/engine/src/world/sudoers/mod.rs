//! Règles de `sudo` : le contenu de `/etc/sudoers` et des fichiers qu'il inclut.
//!
//! Les alias et les autres formes non simulées écartent leur règle, avec un message. Une règle écartée ne doit jamais
//! élargir ce qui est permis : si elle pouvait restreindre quelqu'un, `sudo` lui est refusé.
//!
//! Root peut écrire ces fichiers comme il veut. Leur lecture est donc bornée, et le travail de chaque étape est donné à
//! l'appelant, qui le compte à la ligne : voir [`Sudoers::reading_work`] et [`Sudoers::matching_work`].

mod commands;
mod entry;
mod parser;
mod subject;
mod syntax;
#[cfg(test)]
mod tests;
mod wildcards;

pub use entry::{SudoEntry, SudoGrant};

use std::fmt;
use std::rc::Rc;

use super::Host;
use crate::vfs::Credentials;
use entry::Invocation;
use parser::Parser;
use subject::Subject;

pub(super) const SUDOERS_PATH: &str = "/etc/sudoers";

/// Règles de `sudo` qui concernent un utilisateur sur une machine, au moment où on les lit.
#[derive(Debug, Default)]
pub struct Sudoers {
    defaults: Vec<String>,
    rules: Vec<SudoRule>,
    ignored: Vec<Message>,
    blockers: Vec<Message>,
    reading_work: u64,
}

/// Règle qui concerne l'utilisateur, réduite à ses commandes.
#[derive(Debug)]
pub struct SudoRule {
    grants: Vec<SudoGrant>,
}

/// Annonce d'une règle écartée. Le nom du fichier est partagé : il peut être long, et ses règles nombreuses.
#[derive(Debug, PartialEq, Eq)]
struct Message {
    line: u64,
    file: Rc<str>,
    reason: String,
}

impl Sudoers {
    /// Lit les règles qui concernent `who` ; sans `/etc/sudoers`, il n'y en a aucune.
    pub fn read(host: &Host, who: &Credentials) -> Self {
        let users = host.users();
        let subject = Subject::new(who, &users, host);
        let mut sudoers = Parser::new(host.files(), &subject).parse(SUDOERS_PATH);
        sudoers.reading_work += subject.work();
        sudoers
    }

    /// Travail fait par [`Sudoers::read`], en caractères de texte lus, à compter à la ligne qui a lancé `sudo`.
    pub fn reading_work(&self) -> u64 {
        self.reading_work
    }

    /// Travail que demandera [`Sudoers::allows`], au plus, dans la même unité : à compter avant de l'appeler.
    pub fn matching_work(&self, argv: &[String]) -> u64 {
        let arguments: u64 = argv.iter().map(|word| word.len() as u64 + 1).sum();
        let grants = self.rules.iter().flat_map(SudoRule::grants);
        grants.map(|grant| grant.matching_work(arguments)).sum()
    }

    /// Options `Defaults`, telles que les affiche `sudo -l`.
    pub fn defaults(&self) -> &[String] {
        &self.defaults
    }

    /// Règles écartées sans danger, à annoncer : `fichier, ligne N : raison`.
    pub fn ignored(&self) -> Vec<String> {
        self.ignored.iter().map(Message::to_string).collect()
    }

    /// Règles écartées qui pouvaient restreindre l'utilisateur. S'il y en a une, `sudo` lui est refusé.
    pub fn blockers(&self) -> Vec<String> {
        self.blockers.iter().map(Message::to_string).collect()
    }

    /// Règles qui s'appliquent à l'utilisateur sur cette machine, dans l'ordre des fichiers.
    pub fn rules(&self) -> &[SudoRule] {
        &self.rules
    }

    /// Entrée qui permet de lancer `argv` en tant que `target` ; `None` si c'est interdit. La dernière entrée qui
    /// correspond l'emporte. `argv` commence par le nom de la commande, sans son dossier.
    ///
    /// Ne tient pas compte des règles écartées : voir [`Sudoers::blockers`].
    pub fn allows(&self, argv: &[String], target: &str) -> Option<&SudoEntry> {
        let invocation = Invocation::new(argv)?;
        let grants = self.rules.iter().flat_map(SudoRule::grants);
        grants
            .filter(|grant| grant.accepts_target(target))
            .flat_map(SudoGrant::entries)
            .rfind(|entry| entry.accepts(&invocation))
            .filter(|entry| !entry.is_negated())
    }
}

impl SudoRule {
    /// Commandes de la règle, groupées par parenthèse.
    pub fn grants(&self) -> &[SudoGrant] {
        &self.grants
    }
}

impl fmt::Display for Message {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self { line, file, reason } = self;
        write!(formatter, "{file}, ligne {line} : {reason}")
    }
}
