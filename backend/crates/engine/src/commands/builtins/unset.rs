//! `unset` : supprime des variables.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::shell::{is_name, is_name_start, name_length};

/// Travail de chercher ou de refuser un nom, en caractères, en plus de le lire.
const NAME_COST: u64 = 7;

static MANUAL: Manual = Manual {
    synopsis: &["unset [-v] nom..."],
    description: &[
        "unset supprime une variable du shell, et de l'environnement si elle était exportée.",
    ],
    options: &[("-v", "des variables (par défaut).")],
    examples: &[("unset CIBLE", "supprime la variable CIBLE.")],
    not_simulated: Some("-f (fonctions), -n."),
    see_also: &["export", "env"],
};

pub(in crate::commands) struct Unset;

impl Command for Unset {
    fn name(&self) -> &'static str {
        "unset"
    }

    fn summary(&self) -> &'static str {
        "Supprime des variables."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let names = match context.arguments() {
            [first, rest @ ..] if first == "-v" || first == "--" => rest,
            [first, ..] if first.starts_with('-') && first != "-" => {
                return Ok(CommandResult::unsupported_option("unset", first));
            }
            names => names,
        };
        let mut errors = Vec::new();
        let work = names.iter().map(|name| cost_of(name));
        context.charge_uncounted(work.sum())?;
        for name in names {
            if is_name(name) {
                let search = context.environment().cost_of_search(name);
                context.charge_uncounted(search)?;
                context.environment_mut()?.unset(name);
            } else {
                errors.push(format!("bash: unset: `{name}': not a valid identifier"));
            }
        }
        Ok(CommandResult::from_errors(&errors))
    }
}

/// Travail de supprimer la variable `name` ; un texte qui n'est pas un nom n'est lu que jusqu'au caractère interdit.
fn cost_of(name: &str) -> u64 {
    let is_begun = name.starts_with(is_name_start);
    let length = if is_begun { name_length(name) } else { 0 };
    NAME_COST + cost::read(length)
}
