//! `cat` : contenu de fichiers.

mod format;
#[cfg(test)]
mod tests;

use std::convert::Infallible;

use format::{Formatter, LineStyle};

use super::options::{Argument, OptionSpec, gnu_missing_value};
use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

const NAME: &str = "cat";
const MAX_FILES: usize = 64;
/// Sortie au-delà de laquelle les fichiers suivants ne sont plus lus, en caractères.
const MAX_LENGTH: usize = 1024 * 1024;
const LENGTH_NOTICE: &str = "(CyberLab) entrée limitée à 1 Mio par commande";
const WORK_NOTICE: &str =
    "cat: (CyberLab) arrêt : trop de texte traité sur cette ligne (boucle ou tube trop gros).";

/// Changement qu'une option apporte à la présentation.
type StyleChange = fn(&mut LineStyle);

const OPTIONS: OptionSpec<StyleChange, Infallible> = OptionSpec {
    command: NAME,
    flags: &[
        ('n', |style| style.numbers_lines = true),
        ('b', |style| style.numbers_filled_lines = true),
        ('s', |style| style.squeezes_blank_lines = true),
        ('E', |style| style.shows_ends = true),
        ('T', |style| style.shows_tabs = true),
        ('v', |style| style.shows_invisible = true),
        ('A', |style| {
            style.shows_invisible = true;
            style.shows_ends = true;
            style.shows_tabs = true;
        }),
        ('e', |style| {
            style.shows_invisible = true;
            style.shows_ends = true;
        }),
        ('t', |style| {
            style.shows_invisible = true;
            style.shows_tabs = true;
        }),
        // Sortie sans tampon : sans effet, comme dans GNU.
        ('u', |_| {}),
    ],
    valued: &[],
    long: &[
        ("--number", 'n'),
        ("--number-nonblank", 'b'),
        ("--squeeze-blank", 's'),
        ("--show-ends", 'E'),
        ("--show-tabs", 'T'),
        ("--show-nonprinting", 'v'),
        ("--show-all", 'A'),
    ],
    has_end_marker: true,
    missing_value: gnu_missing_value,
};

static MANUAL: Manual = Manual {
    synopsis: &["cat [-nbsAETv] [fichier...]"],
    description: &[
        "cat affiche le contenu d'un ou plusieurs fichiers texte, les uns à la suite des autres. Sans fichier (ou avec -), il relit ce qu'on lui envoie par un tube (|).",
        "Il faut le droit de lecture (r) sur le fichier : sinon, « Permission denied ».",
    ],
    options: &[
        ("-n", "numérote toutes les lignes."),
        ("-b", "numérote seulement les lignes non vides."),
        ("-s", "fusionne les lignes vides successives."),
        (
            "-A",
            "montre l'invisible : $ en fin de ligne, ^I pour une tabulation, ^M pour un retour chariot Windows.",
        ),
        ("-E", "seulement les $ de fin de ligne."),
        ("-T", "seulement les tabulations (^I)."),
        ("-v", "seulement les autres caractères invisibles."),
    ],
    examples: &[
        ("cat /etc/passwd", "la liste des comptes de la machine."),
        ("cat -n /etc/hosts", "le fichier avec ses numéros de ligne."),
        (
            "cat -A /etc/hosts",
            "repère les espaces et tabulations cachés.",
        ),
        (
            "cat /etc/passwd | grep bash",
            "envoie le contenu à une autre commande.",
        ),
    ],
    not_simulated: None,
    see_also: &["less", "head", "tail", "grep"],
};

pub(super) struct Cat;

impl Command for Cat {
    fn name(&self) -> &'static str {
        NAME
    }

    fn summary(&self) -> &'static str {
        "Affiche le contenu de fichiers."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        match parse(context.arguments()) {
            Ok((style, files)) => concatenate(style, &files, context),
            Err(refusal) => Ok(refusal),
        }
    }
}

/// Présentation demandée et noms des fichiers.
fn parse(arguments: &[String]) -> Result<(LineStyle, Vec<&str>), CommandResult> {
    let mut style = LineStyle::default();
    let mut files = Vec::new();
    for argument in OPTIONS.read(arguments) {
        match argument? {
            Argument::Operand(file) => files.push(file),
            Argument::Flag(change) => change(&mut style),
            Argument::Valued(never, _) => match never {},
        }
    }
    if files.len() > MAX_FILES {
        let message = "bash: /usr/bin/cat: Argument list too long";
        return Err(CommandResult::failure(message, 126));
    }
    Ok((style, files))
}

fn concatenate(
    style: LineStyle,
    files: &[&str],
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    let limits = context.limits();
    let mut formatter = Formatter::new(style);
    let mut length = 0;
    let mut errors = Vec::new();
    let mut exit_code = 0;
    for file in files {
        limits.check_budget()?;
        if length >= MAX_LENGTH {
            errors.push(LENGTH_NOTICE.to_owned());
            break;
        }
        // Entrée standard : vide tant que les tubes et les redirections ne sont pas portés.
        if *file == "-" {
            continue;
        }
        let text = match context.read_file(file) {
            Ok(text) => text,
            Err(error) => {
                errors.push(format!("{NAME}: {file}: {error}"));
                exit_code = 1;
                continue;
            }
        };
        formatter.append(&text, limits)?;
        let previous_length = length;
        length = formatter.output().chars().count();
        let processed = text.chars().count() + length - previous_length;
        if !limits.spend_text_work(processed as u64) {
            errors.push(WORK_NOTICE.to_owned());
            exit_code = 1;
            break;
        }
    }
    let output = formatter.into_output();
    Ok(CommandResult::new(output, errors.join("\n"), exit_code))
}
