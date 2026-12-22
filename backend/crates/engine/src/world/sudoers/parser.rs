use std::rc::Rc;

use super::commands::{may_restrict, names_several_machines, parse_grants};
use super::subject::Subject;
use super::syntax::{
    after_word, default_option, included_path, is_alias_definition, logical_lines, numeric_name,
    scoped_defaults, split_commas, split_subjects, unsupported_name, without_comment,
};
use super::{Message, SudoRule, Sudoers};
use crate::text::trim;
use crate::vfs::{Credentials, Vfs};

/// Profondeur des fichiers inclus les uns par les autres, comme la limite de sudo.
const MAX_INCLUDE_DEPTH: u32 = 8;
/// Travail accordé à la lecture de tous les fichiers, inclus compris : un fichier peut s'inclure lui-même plusieurs
/// fois, donc être lu un nombre démesuré de fois. L'unité est l'octet de texte ; un nom d'un dossier, un composant de
/// chemin parcouru en coûtent autant.
pub(super) const MAX_READING: u64 = 2 * 1024 * 1024;
/// Travail compté pour ouvrir un fichier, même vide ou absent.
const OPENING_COST: u64 = 64;
/// Travail compté pour chaque ligne lue, en caractères, en plus de son texte.
const LINE_COST: u64 = 8;
/// Travail compté pour chaque règle, et pour chacun de ses caractères : ses noms et ses commandes sont copiés.
const RULE_COST: u64 = 64;
const RULE_CHARACTER_COST: u64 = 1;
/// Règles écartées dont le message est gardé.
pub(super) const MAX_MESSAGES: usize = 100;

const UNKNOWN_SYNTAX: &str = "syntaxe non reconnue";

/// Lit `/etc/sudoers` et les fichiers qu'il inclut. Seules les règles qui concernent `subject` sont gardées.
pub(super) struct Parser<'a> {
    files: &'a Vfs,
    subject: &'a Subject<'a>,
    found: Sudoers,
    /// Travail fait, chemins compris, que [`MAX_READING`] limite.
    reading: u64,
    /// Composants de chemin parcourus.
    steps: u64,
    /// Travail fait pour découper les lignes et comprendre les règles.
    parsing: u64,
}

/// Endroit d'une règle, cité dans les messages.
#[derive(Clone, Copy)]
struct Place<'a> {
    file: &'a Rc<str>,
    line: u64,
}

impl Place<'_> {
    fn message(self, reason: impl Into<String>) -> Message {
        Message {
            line: self.line,
            file: Rc::clone(self.file),
            reason: reason.into(),
        }
    }
}

/// Lecture abandonnée à une limite. Ce qui n'est pas lu pouvait restreindre quelqu'un : `sudo` est refusé à tous.
struct Abandoned(Message);

impl<'a> Parser<'a> {
    pub(super) fn new(files: &'a Vfs, subject: &'a Subject<'a>) -> Self {
        Self {
            files,
            subject,
            found: Sudoers::default(),
            reading: 0,
            steps: 0,
            parsing: 0,
        }
    }

    /// Règles trouvées, et travail fait, en caractères ; les chemins sont comptés par le disque.
    pub(super) fn parse(mut self, path: &str) -> (Sudoers, u64) {
        let file = Rc::from(path);
        let start = Place {
            file: &file,
            line: 1,
        };
        if let Err(Abandoned(message)) = self.read_file(path, start, 0) {
            self.found.blockers.push(message);
        }
        (self.found, self.reading - self.steps + self.parsing)
    }

    /// Lit un fichier, inclus à l'endroit `place` ; un fichier absent est ignoré.
    fn read_file(&mut self, path: &str, place: Place<'_>, depth: u32) -> Result<(), Abandoned> {
        let files = self.files;
        let steps = files.steps();
        let text = files.read(path, Credentials::shared_root());
        let text = text.unwrap_or_default();
        self.spend(files.steps() - steps, text.len() as u64, place)?;
        let file = Rc::from(path);
        for (line, text) in logical_lines(text) {
            self.parsing += LINE_COST;
            self.read_line(trim(&text), Place { file: &file, line }, depth)?;
        }
        Ok(())
    }

    /// Compte le travail d'un fichier ou d'un dossier ouvert.
    fn spend(&mut self, steps: u64, text: u64, place: Place<'_>) -> Result<(), Abandoned> {
        self.steps += steps;
        self.reading += OPENING_COST + steps + text;
        if self.reading > MAX_READING {
            return Err(Abandoned(place.message("trop de fichiers inclus")));
        }
        Ok(())
    }

    fn read_line(&mut self, line: &str, place: Place<'_>, depth: u32) -> Result<(), Abandoned> {
        if let Some((is_directory, target)) = included_path(line) {
            if depth == MAX_INCLUDE_DEPTH {
                return Ok(());
            }
            let path = absolute(target, place.file);
            return if is_directory {
                self.read_directory(&path, place, depth + 1)
            } else {
                self.read_file(&path, place, depth + 1)
            };
        }
        let line = without_comment(line);
        if line.is_empty() || is_alias_definition(line) {
            return Ok(());
        }
        self.parsing += RULE_COST + line.len() as u64 * RULE_CHARACTER_COST;
        if let Some(options) = after_word(line, "Defaults") {
            let options = split_commas(options).into_iter().map(default_option);
            self.found.defaults.extend(options);
            Ok(())
        } else if let Some(scope) = scoped_defaults(line) {
            self.ignore(place, format!("« {scope} » non simulé"))
        } else {
            self.read_rule(line, place)
        }
    }

    fn read_directory(
        &mut self,
        path: &str,
        place: Place<'_>,
        depth: u32,
    ) -> Result<(), Abandoned> {
        let files = self.files;
        let steps = files.steps();
        let names = files.list(path, Credentials::shared_root());
        let names = names.unwrap_or_default();
        self.spend(files.steps() - steps, names.len() as u64, place)?;
        // Comme sudo : les noms qui finissent par « ~ » ou contiennent un point sont ignorés.
        let is_read = |name: &&str| !name.ends_with('~') && !name.contains('.');
        for name in names.into_iter().filter(is_read) {
            self.read_file(&format!("{path}/{name}"), place, depth)?;
        }
        Ok(())
    }

    /// Règle `utilisateurs machines = commandes`.
    fn read_rule(&mut self, line: &str, place: Place<'_>) -> Result<(), Abandoned> {
        let Some((left, commands)) = line.split_once('=') else {
            return self.block(place, UNKNOWN_SYNTAX);
        };
        let Some((who, machines)) = split_subjects(left) else {
            return self.drop_rule(None, commands, place, UNKNOWN_SYNTAX);
        };
        if names_several_machines(commands) {
            let reason = "plusieurs hôtes dans une même règle";
            return self.drop_rule(Some(who), commands, place, reason);
        }
        let mut names = who.iter().chain(&machines);
        let grants = match names.find_map(|name| unsupported_name(name)) {
            Some(reason) => Err(reason),
            None => parse_grants(commands),
        };
        match grants {
            Ok(grants) => {
                if self.subject.is_on(&machines) && self.subject.is_among(&who) {
                    self.found.rules.push(SudoRule { grants });
                }
                Ok(())
            }
            Err(reason) => self.drop_rule(Some(who), commands, place, reason),
        }
    }

    /// Écarte une règle. Si elle pouvait interdire une commande, `sudo` est refusé à ceux qu'elle visait, ou à tous si
    /// on ne sait pas les reconnaître ; sinon elle est seulement annoncée.
    fn drop_rule(
        &mut self,
        who: Option<Vec<String>>,
        commands: &str,
        place: Place<'_>,
        reason: impl Into<String>,
    ) -> Result<(), Abandoned> {
        if !may_restrict(commands) {
            return self.ignore(place, reason);
        }
        let is_known =
            |name: &String| unsupported_name(name).is_none() || numeric_name(name).is_some();
        match who.filter(|names| names.iter().all(is_known)) {
            Some(names) if !self.subject.is_among(&names) => Ok(()),
            _ => self.block(place, reason),
        }
    }

    /// Note une règle écartée sans danger.
    fn ignore(&mut self, place: Place<'_>, reason: impl Into<String>) -> Result<(), Abandoned> {
        note(&mut self.found.ignored, place.message(reason));
        self.check_messages(place)
    }

    /// Note une règle écartée qui pouvait restreindre l'utilisateur.
    fn block(&mut self, place: Place<'_>, reason: impl Into<String>) -> Result<(), Abandoned> {
        note(&mut self.found.blockers, place.message(reason));
        self.check_messages(place)
    }

    fn check_messages(&self, place: Place<'_>) -> Result<(), Abandoned> {
        if self.found.ignored.len() + self.found.blockers.len() > MAX_MESSAGES {
            return Err(Abandoned(place.message("trop de règles non simulées")));
        }
        Ok(())
    }
}

/// Ajoute un message, une seule fois si son fichier est lu plusieurs fois.
fn note(messages: &mut Vec<Message>, message: Message) {
    if !messages.contains(&message) {
        messages.push(message);
    }
}

/// Chemin d'un fichier inclus ; un chemin relatif part du dossier du fichier qui l'inclut.
fn absolute(path: &str, included_by: &str) -> String {
    let directory = included_by
        .rsplit_once('/')
        .map_or("", |(before, _)| before);
    if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("{directory}/{path}")
    }
}
