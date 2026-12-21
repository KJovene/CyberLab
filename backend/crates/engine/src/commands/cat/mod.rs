//! `cat` : contenu de fichiers.

mod format;
#[cfg(test)]
mod tests;

use format::{Formatter, LineStyle, Numbering};

use super::options::{Argument, OptionError, OptionSpec};
use super::{Command, CommandContext, CommandResult, Manual};

const NAME: &str = "cat";
const MAX_FILES: usize = 64;
/// Sortie au-delà de laquelle les fichiers suivants ne sont plus lus, en caractères.
const MAX_LENGTH: usize = 1024 * 1024;
const LENGTH_NOTICE: &str = "(CyberLab) entrée limitée à 1 Mio par commande";

const OPTIONS: OptionSpec = OptionSpec {
    flags: "nbsETvAetu",
    valued: "",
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

    fn run(&self, context: &mut CommandContext<'_>) -> CommandResult {
        match parse(context.arguments()) {
            Ok((style, files)) => concatenate(style, &files, context),
            Err(refusal) => refusal,
        }
    }
}

/// Présentation demandée et noms des fichiers.
fn parse(arguments: &[String]) -> Result<(LineStyle, Vec<&str>), CommandResult> {
    let mut style = LineStyle::default();
    let mut files = Vec::new();
    for argument in OPTIONS.read(arguments) {
        match argument {
            Ok(Argument::Operand(file)) => files.push(file),
            Ok(Argument::Flag(letter) | Argument::Valued(letter, _)) => apply(letter, &mut style),
            Err(OptionError::Unsupported(option)) => {
                return Err(CommandResult::unsupported_option(NAME, &option));
            }
            // Aucune option de `cat` ne prend de valeur.
            Err(OptionError::MissingValue(_)) => {}
        }
    }
    if files.len() > MAX_FILES {
        let message = "bash: /usr/bin/cat: Argument list too long";
        return Err(CommandResult::failure(message, 126));
    }
    Ok((style, files))
}

fn apply(letter: char, style: &mut LineStyle) {
    match letter {
        // `-b` l'emporte sur `-n`, quel que soit leur ordre.
        'n' if style.numbering == Numbering::None => style.numbering = Numbering::AllLines,
        'b' => style.numbering = Numbering::FilledLines,
        's' => style.squeezes_blank_lines = true,
        _ => {}
    }
    style.shows_ends |= "EAe".contains(letter);
    style.shows_tabs |= "TAt".contains(letter);
    style.shows_invisible |= "vAet".contains(letter);
}

fn concatenate(
    style: LineStyle,
    files: &[&str],
    context: &mut CommandContext<'_>,
) -> CommandResult {
    let mut formatter = Formatter::new(style);
    let mut errors = Vec::new();
    let mut exit_code = 0;
    for file in files {
        if formatter.output().chars().count() >= MAX_LENGTH {
            errors.push(LENGTH_NOTICE.to_owned());
            break;
        }
        // Entrée standard : vide tant que les tubes et les redirections ne sont pas portés.
        if *file == "-" {
            continue;
        }
        match context.read_file(file) {
            Ok(text) => formatter.append(&text),
            Err(error) => {
                errors.push(format!("{NAME}: {file}: {error}"));
                exit_code = 1;
            }
        }
    }
    CommandResult::new(formatter.into_output(), errors.join("\n"), exit_code)
}
