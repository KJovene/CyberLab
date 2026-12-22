//! `pwd` : dossier courant.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

static MANUAL: Manual = Manual {
    synopsis: &["pwd"],
    description: &[
        "pwd affiche le chemin complet du dossier où tu te trouves (le répertoire courant). L'invite en montre souvent une version courte : ~ désigne ton dossier personnel.",
    ],
    options: &[],
    examples: &[
        ("pwd", "affiche par exemple /home/recrue."),
        (
            "cd /var/log && pwd",
            "vérifie où tu es après un déplacement.",
        ),
    ],
    not_simulated: Some("les options -L et -P."),
    see_also: &["cd", "ls"],
};

pub(in crate::commands) struct Pwd;

impl Command for Pwd {
    fn name(&self) -> &'static str {
        "pwd"
    }

    fn summary(&self) -> &'static str {
        "Affiche le répertoire courant."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        match context.arguments().first() {
            Some(option) if option.len() > 1 && option.starts_with('-') && option != "--" => {
                Ok(CommandResult::unsupported_option("pwd", option))
            }
            _ => Ok(CommandResult::success(format!("{}\n", context.directory()))),
        }
    }
}
