use super::commands::{may_restrict, names_several_machines, parse_entries};
use super::syntax::{
    after_word, default_option, included_path, is_alias_definition, logical_lines, numeric_name,
    scoped_defaults, split_commas, split_subjects, unsupported_name, without_comment,
};
use super::{BlockingRule, Contents, SudoRule};
use crate::text::trim;
use crate::vfs::{Credentials, Vfs};

/// Profondeur des fichiers inclus les uns par les autres, comme la limite de sudo.
const MAX_INCLUDE_DEPTH: u32 = 8;
/// Travail accordé à la lecture de tous les fichiers, inclus compris, en octets : un fichier peut s'inclure
/// lui-même plusieurs fois, donc être lu un nombre démesuré de fois.
const MAX_READING: u64 = 2 * 1024 * 1024;
/// Travail compté pour ouvrir un fichier, même vide.
const OPENING_COST: u64 = 64;

const UNKNOWN_SYNTAX: &str = "syntaxe non reconnue";

/// Lit `/etc/sudoers` et les fichiers qu'il inclut.
pub(super) struct Parser<'a> {
    files: &'a Vfs,
    root: Credentials,
    contents: Contents,
    reading_left: u64,
}

/// Endroit d'une règle, cité dans les messages.
#[derive(Clone, Copy)]
struct Place<'a> {
    file: &'a str,
    line: u64,
}

impl Place<'_> {
    fn message(self, reason: &str) -> String {
        format!("{}, ligne {} : {reason}", self.file, self.line)
    }
}

impl<'a> Parser<'a> {
    pub(super) fn new(files: &'a Vfs) -> Self {
        Self {
            files,
            root: Credentials::root(),
            contents: Contents::default(),
            reading_left: MAX_READING,
        }
    }

    pub(super) fn parse(mut self, path: &str) -> Contents {
        let start = Place {
            file: path,
            line: 1,
        };
        self.read_file(path, start, 0);
        self.contents
    }

    /// Lit un fichier, inclus à l'endroit `place` ; un fichier absent est ignoré.
    fn read_file(&mut self, path: &str, place: Place<'_>, depth: u32) {
        let Ok(text) = self.files.read(path, &self.root) else {
            return;
        };
        if !self.spend(OPENING_COST + text.len() as u64, place) {
            return;
        }
        for (number, line) in logical_lines(text) {
            let place = Place {
                file: path,
                line: number,
            };
            self.read_line(trim(&line), place, depth);
        }
    }

    /// Compte le travail d'une lecture ; faux quand il est épuisé. Ce qui n'est pas lu pouvait restreindre quelqu'un.
    fn spend(&mut self, bytes: u64, place: Place<'_>) -> bool {
        let left = self.reading_left.checked_sub(bytes);
        self.reading_left = left.unwrap_or(0);
        if left.is_none() {
            self.block(None, place, "trop de fichiers inclus");
        }
        left.is_some()
    }

    fn read_line(&mut self, line: &str, place: Place<'_>, depth: u32) {
        if let Some((is_directory, target)) = included_path(line) {
            if depth < MAX_INCLUDE_DEPTH {
                self.include(
                    is_directory,
                    &absolute(target, place.file),
                    place,
                    depth + 1,
                );
            }
            return;
        }
        let line = without_comment(line);
        if line.is_empty() || is_alias_definition(line) {
            return;
        }
        if let Some(options) = after_word(line, "Defaults") {
            let options = split_commas(options).into_iter().map(default_option);
            self.contents.defaults.extend(options);
        } else if let Some(scope) = scoped_defaults(line) {
            self.ignore(place, &format!("« {scope} » non simulé"));
        } else {
            self.read_rule(line, place);
        }
    }

    fn include(&mut self, is_directory: bool, path: &str, place: Place<'_>, depth: u32) {
        if !is_directory {
            self.read_file(path, place, depth);
            return;
        }
        let names = self.files.list(path, &self.root).unwrap_or_default();
        if !self.spend(names.len() as u64, place) {
            return;
        }
        // Comme sudo : les noms qui finissent par « ~ » ou contiennent un point sont ignorés.
        for name in names
            .iter()
            .filter(|n| !n.ends_with('~') && !n.contains('.'))
        {
            self.read_file(&format!("{path}/{name}"), place, depth);
        }
    }

    /// Règle `utilisateurs machines = commandes`.
    fn read_rule(&mut self, line: &str, place: Place<'_>) {
        let Some((left, commands)) = line.split_once('=') else {
            self.block(None, place, UNKNOWN_SYNTAX);
            return;
        };
        let Some((who, machines)) = split_subjects(left) else {
            self.drop_rule(None, commands, place, UNKNOWN_SYNTAX);
            return;
        };
        if names_several_machines(commands) {
            let reason = "plusieurs hôtes dans une même règle";
            self.drop_rule(Some(who), commands, place, reason);
            return;
        }
        let mut names = who.iter().chain(&machines);
        let entries = match names.find_map(|name| unsupported_name(name)) {
            Some(reason) => Err(reason),
            None => parse_entries(commands),
        };
        match entries {
            Ok(entries) => self.contents.rules.push(SudoRule {
                who,
                machines,
                entries,
            }),
            Err(reason) => self.drop_rule(Some(who), commands, place, &reason),
        }
    }

    /// Écarte une règle. Si elle pouvait interdire une commande, `sudo` est refusé à ceux qu'elle visait, ou à tous si
    /// on ne sait pas les reconnaître ; sinon elle est seulement annoncée.
    fn drop_rule(
        &mut self,
        who: Option<Vec<String>>,
        commands: &str,
        place: Place<'_>,
        reason: &str,
    ) {
        if may_restrict(commands) {
            let is_known =
                |name: &String| unsupported_name(name).is_none() || numeric_name(name).is_some();
            let who = who.filter(|names| names.iter().all(is_known));
            self.block(who, place, reason);
        } else {
            self.ignore(place, reason);
        }
    }

    fn ignore(&mut self, place: Place<'_>, reason: &str) {
        self.contents.ignored.push(place.message(reason));
    }

    fn block(&mut self, who: Option<Vec<String>>, place: Place<'_>, reason: &str) {
        let reason = place.message(reason);
        self.contents.blocking.push(BlockingRule { who, reason });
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
