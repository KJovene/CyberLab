//! `cat` : contenu de fichiers.

mod format;
#[cfg(test)]
mod tests;

use std::borrow::Cow;
use std::convert::Infallible;
use std::mem;

use format::{Formatter, LineStyle};

use super::options::{Argument, OptionReader, OptionSpec, gnu_missing_value};
use super::text_output::{TextOutput, work_notice};
use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, MAX_OUTPUT_LENGTH, cost};

const NAME: &str = "cat";
const MAX_FILES: usize = 64;
const LENGTH_NOTICE: &str = "(CyberLab) entrée limitée à 1 Mio par commande";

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
        let mut arguments = OPTIONS.read(context.arguments());
        let parsed = parse(&mut arguments);
        context.charge_uncounted(arguments.work())?;
        match parsed {
            Ok((style, files)) => concatenate(style, &files, context),
            Err(refusal) => Ok(refusal),
        }
    }
}

/// Présentation demandée et noms des fichiers.
fn parse<'a>(
    arguments: &mut OptionReader<'a, StyleChange, Infallible>,
) -> Result<(LineStyle, Vec<&'a str>), CommandResult> {
    let mut style = LineStyle::default();
    let mut files = Vec::new();
    for argument in arguments {
        match argument? {
            Argument::Operand(file) => files.push(file),
            Argument::Flag(change) => change(&mut style),
            Argument::Valued(never, _) => match never {},
        }
    }
    if files.is_empty() {
        files.push("-");
    }
    if files.len() > MAX_FILES {
        return Err(CommandResult::too_many_arguments(NAME));
    }
    Ok((style, files))
}

fn concatenate(
    style: LineStyle,
    files: &[&str],
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    let mut formatter = Formatter::new(style);
    let mut output = TextOutput::new(NAME);
    let mut stdin = context.stdin();
    let mut errors = Vec::new();
    let mut exit_code = 0;
    for file in files {
        context.check_budget()?;
        if output.length() >= MAX_OUTPUT_LENGTH {
            errors.push(LENGTH_NOTICE.to_owned());
            break;
        }
        let text = if *file == "-" {
            // Une deuxième lecture de l'entrée standard n'y trouve plus rien.
            let text = mem::take(&mut stdin);
            // Ses caractères sont comptés même quand la ligne ne peut plus en lire.
            context.charge_uncounted(cost::measured(text.len()))?;
            Cow::Borrowed(text)
        } else {
            match context.read_file(file) {
                Ok(text) => Cow::Owned(text),
                Err(error) => {
                    errors.push(format!("{NAME}: {file}: {error}"));
                    exit_code = 1;
                    continue;
                }
            }
        };
        if !context.spend_text_work(text.chars().count() as u64) {
            errors.push(work_notice(NAME));
            exit_code = 1;
            break;
        }
        formatter.format(&text, &mut output, context)?;
        if output.is_exhausted() {
            break;
        }
    }
    Ok(output.into_result(errors, exit_code))
}
