//! `unset` : supprime des variables.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;
use crate::shell::is_name;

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
        for name in names {
            if is_name(name) {
                context.environment_mut()?.unset(name);
            } else {
                errors.push(format!("bash: unset: `{name}': not a valid identifier"));
            }
        }
        Ok(CommandResult::from_errors(&errors))
    }
}
