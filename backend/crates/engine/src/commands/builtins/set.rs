//! `set` : refusée, avec ce qui la remplace.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

const REFUSAL: &str = "(CyberLab) la commande « set » n'est pas simulée : tape « env » pour voir les variables exportées, ou « echo $NOM ».";

static MANUAL: Manual = Manual {
    synopsis: &["set"],
    description: &[
        "Dans bash, set liste toutes les variables ou change les options du shell (set -e, set -x…). Ce n'est pas simulé dans CyberLab : tape env pour voir les variables exportées, ou echo $NOM pour une variable.",
    ],
    options: &[],
    examples: &[
        ("env", "les variables exportées."),
        ("echo $HOME", "la valeur d'une variable."),
    ],
    not_simulated: Some("set et toutes ses options."),
    see_also: &["env", "export"],
};

pub(in crate::commands) struct Set;

impl Command for Set {
    fn name(&self) -> &'static str {
        "set"
    }

    fn summary(&self) -> &'static str {
        "Options du shell (non simulé)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, _context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::failure(REFUSAL, 2))
    }
}
