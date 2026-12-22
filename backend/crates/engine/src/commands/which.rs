//! `which` : programme lancé pour un nom.

use super::path_search::find_in_path;
use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, work_notice};

/// Noms cherchés à la fois, au plus.
const MAX_NAMES: usize = 64;

static MANUAL: Manual = Manual {
    synopsis: &["which [-a] commande..."],
    description: &[
        "which cherche le programme d'une commande dans les dossiers de la variable PATH et affiche son chemin. Rien n'est affiché pour une commande interne du shell (cd) : utilise type.",
    ],
    options: &[("-a", "tous les emplacements, pas seulement le premier.")],
    examples: &[
        ("which nmap", "affiche /usr/bin/nmap."),
        ("which ifconfig", "affiche /usr/sbin/ifconfig."),
    ],
    not_simulated: None,
    see_also: &["type", "whereis"],
};

pub(super) struct Which;

impl Command for Which {
    fn name(&self) -> &'static str {
        "which"
    }

    fn summary(&self) -> &'static str {
        "Indique quel programme sera lancé pour une commande (chemin dans PATH)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let mut shows_all = false;
        let mut is_silent = false;
        let mut names = Vec::new();
        for argument in context.arguments() {
            match argument.strip_prefix('-') {
                Some(letters)
                    if !letters.is_empty() && letters.chars().all(|c| c == 'a' || c == 's') =>
                {
                    shows_all |= letters.contains('a');
                    is_silent |= letters.contains('s');
                }
                Some(_) => {
                    let message =
                        format!("Illegal option {argument}\nUsage: /usr/bin/which [-as] args");
                    return Ok(CommandResult::failure(message, 2));
                }
                None => names.push(argument),
            }
        }
        if names.is_empty() {
            return Ok(CommandResult::failure("", 1));
        }
        if names.len() > MAX_NAMES {
            return Ok(CommandResult::too_many_arguments("which"));
        }
        let mut output = String::new();
        let mut is_missing = false;
        for name in names {
            let Some(found) = find_in_path(name, context)? else {
                return Ok(CommandResult::new(output, work_notice("which"), 1));
            };
            is_missing |= found.is_empty();
            let shown = if shows_all { found.len() } else { 1 };
            for path in found.iter().take(shown).filter(|_| !is_silent) {
                output.push_str(path);
                output.push('\n');
            }
        }
        Ok(CommandResult::new(output, "", u8::from(is_missing)))
    }
}
