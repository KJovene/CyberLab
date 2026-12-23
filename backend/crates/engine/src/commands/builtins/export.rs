//! `export` : variables visibles par les programmes lancés.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::shell::{Environment, is_name, name_length};

/// Travail de chercher ou de refuser un nom, en caractères, en plus de le lire.
const NAME_COST: u64 = 16;

static MANUAL: Manual = Manual {
    synopsis: &["export nom[=valeur]...", "export [-p]"],
    description: &[
        "export rend une variable visible par les programmes lancés depuis le shell (env la montre). Une variable créée par NOM=valeur reste propre au shell tant qu'elle n'est pas exportée. Sans argument, export liste les variables exportées (au format declare -x).",
    ],
    options: &[("-p", "liste les variables exportées (comme export seul).")],
    examples: &[
        ("export CIBLE=10.10.0.10", "crée la variable et l'exporte."),
        ("nmap $CIBLE", "utilise la variable dans une commande."),
        ("export", "liste les variables exportées."),
    ],
    not_simulated: Some("-n, -f."),
    see_also: &["env", "unset"],
};

pub(in crate::commands) struct Export;

impl Command for Export {
    fn name(&self) -> &'static str {
        "export"
    }

    fn summary(&self) -> &'static str {
        "Exporte des variables (visibles par env et les programmes lancés)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let arguments = match context.arguments() {
            [first, rest @ ..] if first == "-p" || first == "--" => rest,
            [first, ..] if first.starts_with('-') && first != "-" => {
                return Ok(CommandResult::unsupported_option("export", first));
            }
            arguments => arguments,
        };
        if arguments.is_empty() {
            let values = context
                .environment()
                .exported_names()
                .map(|(_, value)| value);
            let lengths = values.map(|value| value.map_or(0, str::len));
            let work = lengths.map(|length| NAME_COST + 2 * cost::searched(length));
            context.charge_uncounted(work.sum())?;
            return Ok(CommandResult::success(declarations(context.environment())));
        }
        let mut errors = Vec::new();
        for argument in arguments {
            let length = name_length(argument);
            context.charge_uncounted(NAME_COST + 2 * cost::searched(length))?;
            let (name, assignment) = argument.split_at(length);
            let is_followed = assignment.is_empty() || assignment.starts_with(['=', '+']);
            if !is_name(name) || !is_followed {
                errors.push(format!(
                    "bash: export: `{argument}': not a valid identifier"
                ));
                continue;
            }
            context.charge_uncounted(cost::measured(assignment.len()))?;
            let environment = context.environment_mut()?;
            if let Some(value) = assignment.strip_prefix('=') {
                environment.set(name, value)?;
            } else if let Some(value) = assignment.strip_prefix("+=") {
                environment.append(name, &value.into())?;
            }
            environment.export(name)?;
        }
        Ok(CommandResult::from_errors(&errors))
    }
}

/// Les variables exportées, telles que bash les relirait.
fn declarations(environment: &Environment) -> String {
    let exported = environment.exported_names();
    exported
        .map(|(name, value)| match value {
            Some(value) => format!("declare -x {name}=\"{}\"\n", escaped(value)),
            None => format!("declare -x {name}\n"),
        })
        .collect()
}

/// Texte à placer entre guillemets doubles.
fn escaped(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(special) = rest.bytes().position(is_special) {
        escaped.push_str(&rest[..special]);
        escaped.push('\\');
        escaped.push_str(&rest[special..=special]);
        rest = &rest[special + 1..];
    }
    escaped.push_str(rest);
    escaped
}

fn is_special(byte: u8) -> bool {
    matches!(byte, b'"' | b'\\' | b'$' | b'`')
}
