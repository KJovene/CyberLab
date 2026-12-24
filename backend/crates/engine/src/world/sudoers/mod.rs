//! Règles de `sudo` : le contenu de `/etc/sudoers` et des fichiers qu'il inclut.
//!
//! Les alias et les autres formes non simulées écartent leur règle, avec un message. Une règle écartée ne doit jamais
//! élargir ce qui est permis : si elle pouvait restreindre quelqu'un, `sudo` lui est refusé.
//!
//! Root peut écrire ces fichiers comme il veut. Leur lecture est donc bornée, et refaite seulement s'ils ont changé
//! ([`SudoersCache`]). Son travail est rendu à l'appelant, qui le compte à la ligne ; [`Sudoers::allows`] et
//! [`Sudoers::listing`] reçoivent de lui la fonction qui le compte.

mod answers;
mod cache;
mod commands;
mod entry;
mod listing;
mod parser;
mod sources;
mod subject;
mod syntax;
#[cfg(test)]
mod tests;
mod wildcards;

pub(super) use cache::SudoersCache;
pub(crate) use cache::SudoersReading;
pub use entry::{SudoEntry, SudoGrant};

use std::cell::OnceCell;
use std::fmt;
use std::rc::Rc;

use answers::{Answers, Position};
use entry::Invocation;
use subject::Subject;

pub(super) const SUDOERS_PATH: &str = "/etc/sudoers";
/// Caractères d'une demande recopiés pour une unité de travail.
const CHARACTERS_COPIED: u64 = 400;

/// Règles de `sudo` qui concernent un utilisateur sur une machine, au moment où on les lit.
#[derive(Debug, Clone)]
pub struct Sudoers {
    user: String,
    /// Nom court.
    machine: String,
    defaults: Vec<String>,
    rules: Vec<SudoRule>,
    ignored: Vec<Message>,
    blockers: Vec<Message>,
    has_passwordless: bool,
    group_searches: u64,
    answers: Answers,
    listing: OnceCell<String>,
}

/// Règle qui concerne l'utilisateur, réduite à ses commandes.
#[derive(Debug, Clone)]
pub struct SudoRule {
    grants: Vec<SudoGrant>,
}

/// Annonce d'une règle écartée. Le nom du fichier est partagé : il peut être long, et ses règles nombreuses.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Message {
    line: u64,
    file: Rc<str>,
    reason: String,
}

impl Sudoers {
    /// Aucune règle encore.
    fn for_subject(subject: &Subject<'_>) -> Self {
        Self {
            user: subject.user.to_owned(),
            machine: subject.short_machine_name().to_owned(),
            defaults: Vec::new(),
            rules: Vec::new(),
            ignored: Vec::new(),
            blockers: Vec::new(),
            has_passwordless: false,
            group_searches: 0,
            answers: Answers::default(),
            listing: OnceCell::new(),
        }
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

    /// Vrai si l'une de ces règles a une commande `NOPASSWD`.
    pub fn has_passwordless(&self) -> bool {
        self.has_passwordless
    }

    /// Groupes cherchés pour trouver ces règles : le moteur TypeScript relit les comptes de la machine à chacun.
    pub(crate) fn group_searches(&self) -> u64 {
        self.group_searches
    }

    /// Entrée qui permet de lancer `argv` en tant que `target` ; `None` si c'est interdit. La dernière entrée qui
    /// correspond l'emporte. `argv` commence par le nom de la commande, sans son dossier.
    ///
    /// Ne tient pas compte des règles écartées : voir [`Sudoers::blockers`]. `charge` reçoit d'avance le travail à faire,
    /// au plus, en caractères comparés ; son erreur l'empêche. Une demande déjà faite n'est pas comparée de nouveau.
    pub fn allows<E>(
        &self,
        argv: &[String],
        target: &str,
        charge: &mut dyn FnMut(u64) -> Result<(), E>,
    ) -> Result<Option<&SudoEntry>, E> {
        let arguments: u64 = argv.iter().map(|word| word.len() as u64 + 1).sum();
        charge(arguments.min(answers::MAX_CHARACTERS as u64) + arguments / CHARACTERS_COPIED)?;
        let position = match self.answers.find(argv, target) {
            Some(known) => known,
            None => {
                let grants = self.rules.iter().flat_map(SudoRule::grants);
                charge(grants.map(|grant| grant.matching_work(arguments)).sum())?;
                let found = self.last_match(argv, target);
                self.answers.keep(argv, target, found);
                found
            }
        };
        let entry = position.map(|(rule, grant, entry)| {
            let grant = &self.rules[rule].grants[grant];
            &grant.entries[entry]
        });
        Ok(entry.filter(|entry| !entry.is_negated()))
    }

    /// Dernière entrée qui parle de cette commande.
    fn last_match(&self, argv: &[String], target: &str) -> Option<Position> {
        let invocation = Invocation::new(argv)?;
        let rules = self.rules.iter().enumerate().rev();
        let mut grants = rules.flat_map(|(rule, described)| {
            let grants = described.grants.iter().enumerate().rev();
            grants.map(move |(grant, described)| (rule, grant, described))
        });
        grants.find_map(|(rule, grant, described)| {
            if !described.accepts_target(target) {
                return None;
            }
            let mut entries = described.entries.iter();
            let entry = entries.rposition(|entry| entry.accepts(&invocation))?;
            Some((rule, grant, entry))
        })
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
