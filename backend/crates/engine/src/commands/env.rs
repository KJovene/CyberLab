//! `env` : variables d'environnement.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};

/// Travail de trier et d'écrire une variable, en caractères, en plus de son texte.
const LISTED_COST: u64 = 9;

static MANUAL: Manual = Manual {
    synopsis: &["env"],
    description: &[
        "env liste les variables d'environnement, une par ligne (NOM=valeur) : celles que reçoivent les programmes lancés depuis le shell. Elles sont créées avec export, ou présentes dès la connexion (HOME, USER, PATH…).",
    ],
    options: &[],
    examples: &[
        ("env", "toutes les variables exportées."),
        ("env | grep PATH", "retrouve une variable."),
        ("A=1 env", "env voit A seulement pendant cette commande."),
    ],
    not_simulated: Some(
        "les options (-i, -u…) et la forme env NOM=valeur commande : écris NOM=valeur commande.",
    ),
    see_also: &["export", "unset", "echo"],
};

pub(super) struct Env;

impl Command for Env {
    fn name(&self) -> &'static str {
        "env"
    }

    fn summary(&self) -> &'static str {
        "Affiche les variables d'environnement (exportées)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        match context.arguments() {
            [] => {
                let environment = context.environment();
                let exported = environment.exported();
                let sorted = LISTED_COST * exported.len() as u64;
                let mut listed = String::new();
                for (name, value) in exported {
                    listed.extend([name, "=", value, "\n"]);
                }
                context.charge_uncounted(sorted + cost::measured(listed.len()))?;
                Ok(CommandResult::success(listed))
            }
            [option, ..] if option.starts_with('-') => {
                Ok(CommandResult::unsupported_option("env", option))
            }
            command => {
                let command = command.join(" ");
                let message = format!(
                    "(CyberLab) « env {command} » n'est pas simulé : tape plutôt « {command} » (avec NOM=valeur devant si besoin)."
                );
                Ok(CommandResult::failure(message, 2))
            }
        }
    }
}
