//! Règles de `sudo` : le contenu de `/etc/sudoers` et des fichiers qu'il inclut.
//!
//! Les alias et les autres formes non simulées écartent leur règle, avec un message. Une règle écartée ne doit jamais
//! élargir ce qui est permis : si elle pouvait restreindre quelqu'un, `sudo` lui est refusé.
//!
//! Root peut écrire ces fichiers comme il veut. Leur lecture est donc bornée, et chaque étape reçoit de l'appelant la
//! fonction qui compte son travail à la ligne : [`Sudoers::read`] et [`Sudoers::allows`] ne s'emploient pas sans elle.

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
    /// Lit les règles qui concernent `who` ; sans `/etc/sudoers`, il n'y en a aucune. `charge` reçoit le travail fait, en
    /// caractères de texte lus ; les chemins parcourus sont déjà comptés par le disque.
    pub fn read(host: &Host, who: &Credentials, charge: &mut dyn FnMut(u64)) -> Self {
        let users = host.users();
        let subject = Subject::new(who, &users, host);
        let (sudoers, characters) = Parser::new(host.files(), &subject).parse(SUDOERS_PATH);
        charge(characters + subject.work());
        sudoers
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
    /// Ne tient pas compte des règles écartées : voir [`Sudoers::blockers`]. `charge` reçoit d'avance le travail à faire,
    /// au plus, en caractères comparés ; son erreur l'empêche.
    pub fn allows<E>(
        &self,
        argv: &[String],
        target: &str,
        charge: &mut dyn FnMut(u64) -> Result<(), E>,
    ) -> Result<Option<&SudoEntry>, E> {
        let grants = || self.rules.iter().flat_map(SudoRule::grants);
        let arguments: u64 = argv.iter().map(|word| word.len() as u64 + 1).sum();
        let comparing: u64 = grants().map(|grant| grant.matching_work(arguments)).sum();
        charge(arguments + comparing)?;
        let Some(invocation) = Invocation::new(argv) else {
            return Ok(None);
        };
        let entry = grants()
            .filter(|grant| grant.accepts_target(target))
            .flat_map(SudoGrant::entries)
            .rfind(|entry| entry.accepts(&invocation));
        Ok(entry.filter(|entry| !entry.is_negated()))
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
