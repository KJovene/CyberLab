//! Lecture simplifiée de la configuration d'Apache 2.4 : sections `<Directory>` et `<Location>`, directives
//! `Options`, `Require all`, `Deny from all` et `Header`.
//!
//! Les sections `<VirtualHost>`, `<IfModule>`… sont transparentes. Les autres, et les directives inconnues ou
//! mal formées, sont ignorées : la configuration ne bloque jamais le service.

use super::header_rule::HeaderRule;
use super::site_path::components;
use crate::text::{is_blank, trim};

const TRANSPARENT_SECTIONS: [&str; 4] = ["virtualhost", "ifmodule", "ifdefine", "ifversion"];

/// Fichier de configuration lu.
#[derive(Debug, Default)]
pub(super) struct ApacheConfig {
    /// Directives hors de toute section.
    global: Vec<Directive>,
    sections: Vec<Section>,
}

#[derive(Debug)]
struct Directive {
    /// En minuscules.
    name: String,
    arguments: Vec<String>,
}

#[derive(Debug)]
struct Section {
    kind: SectionKind,
    path: String,
    directives: Vec<Directive>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SectionKind {
    /// `<Directory>` : un dossier du disque.
    Directory,
    /// `<Location>` : une adresse du site.
    Location,
}

/// Section ouverte pendant la lecture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Scope {
    /// Position dans `ApacheConfig::sections`.
    Section(usize),
    Transparent,
    /// Ignorée avec tout son contenu.
    Skipped,
}

/// Règles applicables à une requête. Par défaut : pas de liste des dossiers, accès permis.
#[derive(Debug, Default)]
pub(super) struct AccessRules {
    lists_directories: bool,
    is_denied: bool,
    headers: Vec<HeaderRule>,
}

impl ApacheConfig {
    pub(super) fn parse(text: &str) -> Self {
        let mut config = Self::default();
        let mut scopes: Vec<Scope> = Vec::new();
        for line in logical_lines(text) {
            if is_closing_tag(&line) {
                scopes.pop();
            } else if let Some((name, arguments)) = opening_tag(&line) {
                let scope = config.open_section(&name, &arguments, &scopes);
                scopes.push(scope);
            } else if !scopes.contains(&Scope::Skipped) {
                config.add_directive(&line, &scopes);
            }
        }
        config
    }

    fn open_section(&mut self, name: &str, arguments: &[String], scopes: &[Scope]) -> Scope {
        let in_section = scopes.iter().any(|scope| *scope != Scope::Transparent);
        if TRANSPARENT_SECTIONS.contains(&name) && !scopes.contains(&Scope::Skipped) {
            return Scope::Transparent;
        }
        let kind = match name {
            "directory" => SectionKind::Directory,
            "location" => SectionKind::Location,
            _ => return Scope::Skipped,
        };
        match arguments {
            [path] if !in_section => match normalized_path(path) {
                Some(path) => {
                    self.sections.push(Section {
                        kind,
                        path,
                        directives: Vec::new(),
                    });
                    Scope::Section(self.sections.len() - 1)
                }
                None => Scope::Skipped,
            },
            _ => Scope::Skipped,
        }
    }

    fn add_directive(&mut self, line: &str, scopes: &[Scope]) {
        let mut words = split_words(line).into_iter();
        let Some(name) = words.next() else { return };
        let directive = Directive {
            name: name.to_lowercase(),
            arguments: words.collect(),
        };
        let section = scopes.iter().rev().find_map(|scope| match scope {
            Scope::Section(position) => Some(*position),
            Scope::Transparent | Scope::Skipped => None,
        });
        match section.and_then(|position| self.sections.get_mut(position)) {
            Some(section) => section.directives.push(directive),
            None => self.global.push(directive),
        }
    }
}

impl AccessRules {
    /// Règles d'une requête : directives globales, puis dossiers qui contiennent `directory` (du plus court
    /// au plus long), puis adresses qui couvrent `url`, chacune l'emportant sur les précédentes.
    pub(super) fn new(configs: &[ApacheConfig], directory: &str, url: &str) -> Self {
        let covering = |kind: SectionKind, path: &str| -> Vec<&Section> {
            let sections = configs.iter().flat_map(|config| &config.sections);
            sections
                .filter(|section| section.kind == kind && is_within(path, &section.path))
                .collect()
        };
        let mut directories = covering(SectionKind::Directory, directory);
        directories.sort_by_key(|section| components(&section.path).count());

        let global = configs.iter().map(|config| &config.global);
        let locations = covering(SectionKind::Location, url);
        let in_sections = directories.iter().chain(&locations).map(|s| &s.directives);
        let mut rules = Self::default();
        for directive in global.chain(in_sections).flatten() {
            rules.apply(directive);
        }
        rules
    }

    /// `Options Indexes` : un dossier sans page d'accueil montre sa liste.
    pub(super) fn lists_directories(&self) -> bool {
        self.lists_directories
    }

    /// `Require all denied` ou `Deny from all`.
    pub(super) fn is_denied(&self) -> bool {
        self.is_denied
    }

    pub(super) fn headers(&self) -> &[HeaderRule] {
        &self.headers
    }

    fn apply(&mut self, directive: &Directive) {
        let arguments: Vec<String> = directive
            .arguments
            .iter()
            .map(|argument| argument.to_lowercase())
            .collect();
        let words: Vec<&str> = arguments.iter().map(String::as_str).collect();
        match (directive.name.as_str(), words.as_slice()) {
            ("options", options) => self.apply_options(options),
            ("require", ["all", "denied"]) | ("deny", ["from", "all"]) => self.is_denied = true,
            ("require", ["all", "granted"]) => self.is_denied = false,
            ("header", _) => self.headers.extend(HeaderRule::parse(&directive.arguments)),
            _ => {}
        }
    }

    /// `Options` ajoute et retire (`+Indexes -Indexes`) ou remplace (`Indexes FollowSymLinks`). Apache refuse
    /// un mélange des deux formes : la directive est alors ignorée.
    fn apply_options(&mut self, options: &[&str]) {
        let is_relative = |option: &&str| option.starts_with(['+', '-']);
        if options.is_empty() {
            return;
        }
        if options.iter().all(is_relative) {
            for option in options {
                match *option {
                    "+indexes" => self.lists_directories = true,
                    "-indexes" => self.lists_directories = false,
                    _ => {}
                }
            }
        } else if !options.iter().any(is_relative) {
            self.lists_directories = options.contains(&"indexes") || options.contains(&"all");
        }
    }
}

/// Lignes utiles : suites `\` jointes, commentaires et lignes vides retirés.
fn logical_lines(text: &str) -> Vec<String> {
    let mut lines = Vec::new();
    let mut pending = String::new();
    for raw in text.replace("\r\n", "\n").split('\n') {
        if let Some(start) = raw.strip_suffix('\\') {
            pending.push_str(start);
            pending.push(' ');
            continue;
        }
        pending.push_str(raw);
        lines.push(std::mem::take(&mut pending));
    }
    lines.push(pending);
    lines
        .iter()
        .filter(|line| !is_blank(line))
        .map(|line| trim(line).to_owned())
        .filter(|line| !line.starts_with('#'))
        .collect()
}

/// `</Directory>`
fn is_closing_tag(line: &str) -> bool {
    let name = line
        .strip_prefix("</")
        .and_then(|rest| rest.strip_suffix('>'));
    name.map(trim).is_some_and(|name| {
        !name.is_empty() && name.chars().all(|letter| letter.is_ascii_alphabetic())
    })
}

/// `<Directory /var/www>` : nom en minuscules et arguments.
fn opening_tag(line: &str) -> Option<(String, Vec<String>)> {
    let inside = trim(line.strip_prefix('<')?.strip_suffix('>')?);
    let end = inside
        .find(|letter: char| !letter.is_ascii_alphabetic())
        .unwrap_or(inside.len());
    let (name, arguments) = inside.split_at(end);
    (!name.is_empty()).then(|| (name.to_ascii_lowercase(), split_words(arguments)))
}

/// Mots d'une ligne, séparés par des espaces ou des tabulations ; les guillemets en gardent, et `\` protège
/// le caractère qui le suit entre guillemets.
fn split_words(line: &str) -> Vec<String> {
    let is_separator = |c: char| c == ' ' || c == '\t';
    let mut words = Vec::new();
    let mut characters = line.chars().peekable();
    while let Some(first) = characters.next() {
        if is_separator(first) {
            continue;
        }
        let mut word = String::new();
        if first == '"' || first == '\'' {
            while let Some(character) = characters.next().filter(|c| *c != first) {
                let escaped = (character == '\\').then(|| characters.next()).flatten();
                word.push(escaped.unwrap_or(character));
            }
        } else {
            word.push(first);
            while let Some(character) = characters.next_if(|c| !is_separator(*c)) {
                word.push(character);
            }
        }
        words.push(word);
    }
    words
}

/// Chemin absolu sans `/` superflu (`/` pour la racine) ; `None` pour un motif ou un chemin relatif.
fn normalized_path(path: &str) -> Option<String> {
    if !path.starts_with('/') || path.contains(['*', '?', '[']) {
        return None;
    }
    let names: Vec<&str> = components(path).collect();
    Some(format!("/{}", names.join("/")))
}

fn is_within(path: &str, parent: &str) -> bool {
    let inside = path.strip_prefix(parent);
    parent == "/" || inside.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}
