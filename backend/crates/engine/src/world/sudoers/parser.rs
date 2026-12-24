use std::rc::Rc;

use super::commands::{may_restrict, names_several_machines, parse_grants};
use super::sources::{Source, SourceReader};
use super::subject::Subject;
use super::syntax::{
    after_word, default_option, included_path, is_alias_definition, is_plain_comment,
    logical_lines, numeric_name, scoped_defaults, split_commas, split_subjects, unsupported_name,
    without_comment,
};
use super::{Message, SudoEntry, SudoGrant, SudoRule, Sudoers};
use crate::text::{WrittenLines, trim};
use crate::vfs::Vfs;

/// Profondeur des fichiers inclus les uns par les autres, comme la limite de sudo.
const MAX_INCLUDE_DEPTH: u32 = 8;
/// Travail accordé à la lecture de tous les fichiers, inclus compris : un fichier peut s'inclure lui-même plusieurs
/// fois, donc être lu un nombre démesuré de fois. L'unité est l'octet de texte ; un nom d'un dossier, un composant de
/// chemin parcouru en coûtent autant.
pub(super) const MAX_READING: u64 = 2 * 1024 * 1024;
/// Travail compté pour ouvrir un fichier, même vide ou absent.
const OPENING_COST: u64 = 64;
/// Travail compté pour chaque ligne qui n'est pas vide, en caractères, en plus de son texte.
const LINE_COST: u64 = 8;
/// Travail compté pour savoir si une ligne est une règle.
const TESTING_COST: u64 = 24;
/// Travail compté pour chaque règle, et pour chacun de ses caractères : ses noms et ses commandes sont copiés.
const RULE_COST: u64 = 40;
const RULE_CHARACTER_COST: u64 = 12;
/// Règles écartées dont le message est gardé.
pub(super) const MAX_MESSAGES: usize = 100;

const UNKNOWN_SYNTAX: &str = "syntaxe non reconnue";

/// Lit `/etc/sudoers` et les fichiers qu'il inclut. Seules les règles qui concernent `subject` sont gardées.
pub(super) struct Parser<'a> {
    reader: SourceReader<'a>,
    subject: &'a Subject<'a>,
    found: Sudoers,
    sources: Vec<Source>,
    /// Travail fait, chemins compris, que [`MAX_READING`] limite.
    reading: u64,
    /// Composants de chemin parcourus.
    steps: u64,
    /// Travail fait pour découper les lignes et comprendre les règles.
    parsing: u64,
    /// Caractères des règles.
    rule_characters: u64,
}

/// Règles lues, et ce que leur lecture a demandé.
pub(super) struct Parsed {
    pub(super) sudoers: Sudoers,
    /// Tout ce qui a été lu, dans l'ordre.
    pub(super) sources: Vec<Source>,
    /// Place à compter pour les garder, en caractères.
    pub(super) weight: u64,
    /// Travail fait, en caractères ; les chemins sont comptés par le disque.
    pub(super) work: u64,
    /// Voir [`SourceReader`].
    pub(super) repeated_steps: u64,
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
            reader: SourceReader::new(files),
            subject,
            found: Sudoers::for_subject(subject),
            sources: Vec::new(),
            reading: 0,
            steps: 0,
            parsing: 0,
            rule_characters: 0,
        }
    }

    pub(super) fn parse(mut self, path: &str) -> Parsed {
        let file = Rc::from(path);
        let start = Place {
            file: &file,
            line: 1,
        };
        let steps = self.reader.steps();
        let opened = self.reader.read_main(path);
        if let Err(Abandoned(message)) = self.read_file(path, opened, steps, start, 0) {
            self.found.blockers.push(message);
        }
        self.found.group_searches = self.subject.group_searches();
        let sources: u64 = self.sources.iter().map(Source::weight).sum();
        Parsed {
            sudoers: self.found,
            sources: self.sources,
            weight: self.rule_characters + sources,
            work: self.reading - self.steps + self.parsing,
            repeated_steps: self.reader.repeated_steps,
        }
    }

    /// Lit un fichier inclus à l'endroit `place` ; un fichier absent est ignoré.
    fn include_file(&mut self, path: &str, place: Place<'_>, depth: u32) -> Result<(), Abandoned> {
        let steps = self.reader.steps();
        let opened = self.reader.read_included(path);
        self.read_file(path, opened, steps, place, depth)
    }

    /// Lit le texte d'un fichier ouvert quand le disque comptait `steps` composants.
    fn read_file(
        &mut self,
        path: &str,
        (text, source): (&str, Source),
        steps: u64,
        place: Place<'_>,
        depth: u32,
    ) -> Result<(), Abandoned> {
        self.sources.push(source);
        self.spend(self.reader.steps() - steps, text.len() as u64, place)?;
        self.parsing += WrittenLines::of(text).count() as u64 * LINE_COST;
        let file = Rc::from(path);
        for (line, text) in logical_lines(text) {
            let text = trim(&text);
            if !text.is_empty() && !is_plain_comment(text) {
                self.read_line(text, Place { file: &file, line }, depth)?;
            }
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
                self.include_file(&path, place, depth + 1)
            };
        }
        let line = without_comment(line);
        if line.is_empty() {
            return Ok(());
        }
        self.parsing += TESTING_COST;
        if is_alias_definition(line) {
            return Ok(());
        }
        self.rule_characters += line.len() as u64;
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
        let steps = self.reader.steps();
        let (names, count, source) = self.reader.list(path);
        self.sources.push(source);
        self.spend(self.reader.steps() - steps, count, place)?;
        for name in names {
            self.include_file(&format!("{path}/{name}"), place, depth)?;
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
                    let mut entries = grants.iter().flat_map(SudoGrant::entries);
                    self.found.has_passwordless |= entries.any(SudoEntry::is_passwordless);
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

/// Chemin d'un fichier inclus ; un chemin relatif part du dossier du fichier qui l'inclut. Depuis la racine, il commence
/// par deux barres : les messages le citent ainsi.
fn absolute(path: &str, included_by: &str) -> String {
    let directory = match included_by.rsplit_once('/') {
        Some((directory, _)) if !directory.is_empty() => directory,
        _ => "/",
    };
    if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("{directory}/{path}")
    }
}
