//! Commandes du terminal.

mod accounts;
mod bash;
mod builtins;
mod cat;
mod clear;
mod context;
mod curl;
mod env;
mod exit;
mod game;
mod id;
mod kill;
mod manual;
mod nmap;
mod options;
mod path_search;
mod programs;
mod ps;
mod registry;
mod result;
mod su;
mod sudo;
#[cfg(test)]
mod tests;
mod text_output;
mod which;
mod whoami;

pub(crate) use bash::{interactive_shell, missing_file};
pub use context::CommandContext;
pub(crate) use context::{CommandCall, LineContext};
pub use manual::Manual;
pub(crate) use programs::program_at;
pub use registry::CommandRegistry;
pub use result::CommandResult;

use crate::limits::{Interruption, cost};

/// Fichiers, noms ou processus qu'une commande traite à la fois, au plus.
const MAX_FILE_ARGS: usize = 64;

/// Commande du terminal.
pub trait Command {
    fn name(&self) -> &'static str;

    /// Une ligne, en français.
    fn summary(&self) -> &'static str;

    fn manual(&self) -> &Manual;

    /// La commande s'exécute encore quand le journal des événements de la partie est plein.
    fn runs_with_full_log(&self) -> bool {
        false
    }

    /// Avec ces arguments, la commande ouvre un shell ou un programme qui lit les lignes suivantes : elle refuse de
    /// démarrer si elle n'est pas seule sur sa ligne.
    fn opens_shell(&self, _arguments: &[String]) -> bool {
        false
    }

    /// `--help` en premier argument affiche son aide courte au lieu de la lancer.
    fn has_help_option(&self) -> bool {
        true
    }

    /// Travail de lire `bytes` octets d'arguments, en caractères : la référence ne le compte pas. Le plus souvent, ils ne
    /// sont que comparés à des options, ou cités dans un message.
    fn cost_of_reading(&self, bytes: usize) -> u64 {
        cost::copied(bytes)
    }

    /// Une erreur est une réponse comme une autre ; seule une interruption abandonne la ligne entière.
    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption>;
}

/// Exécute une commande, ou affiche son aide courte si son premier argument est `--help`.
pub(crate) fn launch(
    command: &dyn Command,
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    let asks_help = context
        .arguments()
        .first()
        .is_some_and(|first| first == "--help");
    if asks_help && command.has_help_option() {
        let (name, summary, manual) = (command.name(), command.summary(), command.manual());
        // Une commande interne a l'aide de `help nom`, comme dans bash.
        let help = if programs::is_builtin(name) {
            manual.builtin_help(name, summary)
        } else {
            manual.short_help(name, summary)
        };
        return Ok(CommandResult::success(help));
    }
    let bytes = context.arguments().iter().map(String::len).sum();
    let words = context.arguments().len() as u64;
    context.charge_uncounted(words + command.cost_of_reading(bytes))?;
    command.run(context)
}
