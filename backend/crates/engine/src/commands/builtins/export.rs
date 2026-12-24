//! `export` : variables visibles par les programmes lancés.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::shell::{Environment, is_name_start, name_length};

/// Travail de chercher ou de refuser un nom, en caractères, en plus de le lire.
const NAME_COST: u64 = 16;
/// Travail de montrer une variable, en plus de sa valeur.
const LISTED_COST: u64 = 7;
/// Travail de donner une valeur à ce nom, en plus de la copier.
const VALUE_COST: u64 = 48;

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
            let work = lengths.map(|length| LISTED_COST + 2 * cost::searched(length));
            context.charge_uncounted(work.sum())?;
            return Ok(CommandResult::success(declarations(context.environment())));
        }
        let mut errors = Vec::new();
        for argument in arguments {
            // Un texte qui ne commence pas comme un nom n'est pas lu.
            let is_begun = argument.starts_with(is_name_start);
            let length = if is_begun { name_length(argument) } else { 0 };
            context.charge_uncounted(NAME_COST + cost::read(length))?;
            let (name, assignment) = argument.split_at(length);
            let is_followed = assignment.is_empty() || assignment.starts_with(['=', '+']);
            if !is_begun || !is_followed {
                errors.push(format!(
                    "bash: export: `{argument}': not a valid identifier"
                ));
                continue;
            }
            // Une recherche pour l'exporter, une autre pour lui donner sa valeur.
            let mut work = context.environment().cost_of_search(name);
            if !assignment.is_empty() {
                work += work + VALUE_COST + cost::measured(assignment.len());
            }
            context.charge_uncounted(work)?;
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
    let mut declarations = String::new();
    for (name, value) in environment.exported_names() {
        declarations.push_str("declare -x ");
        declarations.push_str(name);
        if let Some(value) = value {
            declarations.push_str("=\"");
            push_escaped(value, &mut declarations);
            declarations.push('"');
        }
        declarations.push('\n');
    }
    declarations
}

/// Ajoute un texte à placer entre guillemets doubles.
fn push_escaped(value: &str, escaped: &mut String) {
    let mut rest = value;
    while let Some(special) = rest.bytes().position(is_special) {
        escaped.push_str(&rest[..special]);
        escaped.push('\\');
        escaped.push_str(&rest[special..=special]);
        rest = &rest[special + 1..];
    }
    escaped.push_str(rest);
}

fn is_special(byte: u8) -> bool {
    matches!(byte, b'"' | b'\\' | b'$' | b'`')
}
