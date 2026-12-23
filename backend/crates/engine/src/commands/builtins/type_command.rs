//! `type` : comment le shell comprend un nom.

use crate::commands::options::known_letters;
use crate::commands::path_search::find_in_path;
use crate::commands::programs::{is_builtin, is_keyword};
use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost, work_notice};

/// Noms à la fois, au plus.
const MAX_NAMES: usize = 64;

static MANUAL: Manual = Manual {
    synopsis: &["type [-tapPf] nom..."],
    description: &[
        "type dit comment le shell comprend un nom : un mot-clé (for), une commande interne (cd, echo) ou un programme, avec son chemin.",
    ],
    options: &[
        ("-t", "un seul mot : keyword, builtin ou file."),
        (
            "-a",
            "toutes les possibilités : commande interne et programmes.",
        ),
        (
            "-p",
            "le chemin du programme, s'il n'y a pas de commande interne du même nom.",
        ),
        ("-P", "le chemin du programme, toujours."),
        (
            "-f",
            "ignore les fonctions (sans effet : CyberLab n'a pas de fonctions).",
        ),
    ],
    examples: &[
        ("type cd", "cd is a shell builtin."),
        ("type ls", "ls is /usr/bin/ls."),
        (
            "type -a echo",
            "echo est à la fois interne et un programme.",
        ),
    ],
    not_simulated: Some("les alias et les fonctions."),
    see_also: &["which", "help"],
};

pub(in crate::commands) struct Type;

/// Lettre d'une option de `type`.
fn is_option(letter: u8) -> bool {
    matches!(letter, b't' | b'a' | b'P' | b'p' | b'f')
}

/// Options de `type`.
#[derive(Default)]
struct Options {
    /// `-t` : un seul mot.
    is_terse: bool,
    /// `-a` : toutes les possibilités.
    shows_all: bool,
    /// `-p` : le chemin, s'il n'y a ni mot-clé ni commande interne.
    shows_path: bool,
    /// `-P` : le chemin, toujours.
    forces_path: bool,
}

impl Command for Type {
    fn name(&self) -> &'static str {
        "type"
    }

    fn summary(&self) -> &'static str {
        "Indique comment le shell comprend un nom : mot-clé, commande interne ou programme."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let options = context.arguments().iter();
        let options = options.map(|argument| known_letters(argument, is_option));
        context.charge_uncounted(options.map(cost::read).sum())?;
        let (options, names) = match read(context.arguments()) {
            Ok(read) => read,
            Err(refusal) => return Ok(refusal),
        };
        if names.len() > MAX_NAMES {
            return Ok(CommandResult::too_many_arguments("type"));
        }
        let mut output = String::new();
        let mut errors = Vec::new();
        let mut has_failed = false;
        for name in names {
            let Some(paths) = find_in_path(name, context)? else {
                errors.push(work_notice("type"));
                return Ok(CommandResult::new(output, errors.join("\n"), 1));
            };
            let lines = options.describe(name, &paths);
            if lines.is_empty() {
                has_failed |= !options.hides(name);
                if options.reports() {
                    errors.push(format!("bash: type: {name}: not found"));
                }
                continue;
            }
            let shown = if options.shows_all { lines.len() } else { 1 };
            output.push_str(&lines[..shown].join("\n"));
            output.push('\n');
        }
        Ok(CommandResult::new(
            output,
            errors.join("\n"),
            u8::from(has_failed),
        ))
    }
}

fn read(arguments: &[String]) -> Result<(Options, Vec<&String>), CommandResult> {
    let mut options = Options::default();
    let mut names = Vec::new();
    let mut reads_options = true;
    for argument in arguments {
        let letters = argument.strip_prefix('-').filter(|_| reads_options);
        match letters {
            Some("-") => reads_options = false,
            Some(letters)
                if !letters.is_empty() && known_letters(argument, is_option) == letters.len() =>
            {
                options.is_terse |= letters.contains('t');
                options.shows_all |= letters.contains('a');
                options.shows_path |= letters.contains('p');
                options.forces_path |= letters.contains('P');
                // `-f` : CyberLab n'a pas de fonctions.
            }
            Some(letters) if !letters.is_empty() => {
                let option: String = argument.chars().take(2).collect();
                let message = format!(
                    "bash: type: {option}: invalid option\ntype: usage: type [-afptP] name [name ...]"
                );
                return Err(CommandResult::failure(message, 2));
            }
            _ => {
                reads_options = false;
                names.push(argument);
            }
        }
    }
    Ok((options, names))
}

impl Options {
    /// Ce que le shell comprend par `name`, chaque possibilité sur sa ligne.
    fn describe(&self, name: &str, paths: &[String]) -> Vec<String> {
        let is_keyword = is_keyword(name) && !self.forces_path;
        let is_builtin = is_builtin(name) && !self.forces_path;
        let mut lines = Vec::new();
        if is_keyword && !self.shows_path {
            lines.push(self.word("keyword", || format!("{name} is a shell keyword")));
        }
        if is_builtin && !self.shows_path && (self.shows_all || lines.is_empty()) {
            lines.push(self.word("builtin", || format!("{name} is a shell builtin")));
        }
        let is_hidden = self.hides(name);
        if self.shows_all || (lines.is_empty() && !is_hidden) {
            let shown = if self.shows_all {
                paths.len()
            } else {
                paths.len().min(1)
            };
            for path in &paths[..shown] {
                let line = if self.shows_path || self.forces_path {
                    path.clone()
                } else {
                    format!("{name} is {path}")
                };
                lines.push(self.word("file", || line));
            }
        }
        lines
    }

    fn word(&self, terse: &str, sentence: impl FnOnce() -> String) -> String {
        if self.is_terse {
            terse.to_owned()
        } else {
            sentence()
        }
    }

    /// `-p` d'un mot-clé ou d'une commande interne : rien à montrer, sans erreur.
    fn hides(&self, name: &str) -> bool {
        self.shows_path && !self.forces_path && (is_keyword(name) || is_builtin(name))
    }

    /// Un nom introuvable est signalé, sauf avec `-t`, `-p` ou `-P`.
    fn reports(&self) -> bool {
        !self.is_terse && !self.shows_path && !self.forces_path
    }
}
