//! `whoami` : nom de l'utilisateur.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

static MANUAL: Manual = Manual {
    synopsis: &["whoami"],
    description: &[
        "whoami affiche le nom du compte sous lequel tu travailles. Après su, sudo -i ou ssh, c'est la façon la plus rapide de vérifier qui tu es devenu.",
    ],
    options: &[],
    examples: &[
        ("whoami", "affiche par exemple recrue."),
        ("sudo whoami", "affiche root si sudo t'y autorise."),
    ],
    not_simulated: None,
    see_also: &["id", "groups", "su", "sudo"],
};

pub(super) struct WhoAmI;

impl Command for WhoAmI {
    fn name(&self) -> &'static str {
        "whoami"
    }

    fn summary(&self) -> &'static str {
        "Affiche ton nom d'utilisateur."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::success(format!(
            "{}\n",
            context.credentials().user()
        )))
    }
}
