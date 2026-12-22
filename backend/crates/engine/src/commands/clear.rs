//! `clear` : efface l'écran.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

/// Séquence qui efface un terminal xterm : écrite telle quelle dans un tube ou un fichier.
const CLEAR_SEQUENCE: &str = "\u{1b}[H\u{1b}[2J\u{1b}[3J";

static MANUAL: Manual = Manual {
    synopsis: &["clear"],
    description: &[
        "clear vide l'écran du terminal pour repartir sur une page propre. Ton historique de commandes (history) n'est pas effacé.",
    ],
    options: &[],
    examples: &[("clear", "efface l'écran.")],
    not_simulated: Some("-x, -T."),
    see_also: &["history"],
};

pub(super) struct Clear;

impl Command for Clear {
    fn name(&self) -> &'static str {
        "clear"
    }

    fn summary(&self) -> &'static str {
        "Efface l'écran du terminal."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let mut arguments = context.arguments().iter();
        let option = arguments.find(|argument| argument.len() > 1 && argument.starts_with('-'));
        Ok(match option {
            Some(option) => CommandResult::unsupported_option("clear", option),
            None => CommandResult::success(CLEAR_SEQUENCE).clearing_screen(),
        })
    }
}
