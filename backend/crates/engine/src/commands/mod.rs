//! Commandes du terminal.

mod cat;
mod context;
mod curl;
mod game;
mod manual;
mod nmap;
mod options;
mod registry;
mod result;
#[cfg(test)]
mod tests;

pub use context::CommandContext;
pub use manual::Manual;
pub use registry::CommandRegistry;
pub use result::CommandResult;

use crate::limits::Interruption;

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

    /// Une erreur est une réponse comme une autre ; seule une interruption abandonne la ligne entière.
    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption>;
}

/// Exécute une commande, ou affiche son aide courte si son premier argument est `--help`.
pub(crate) fn launch(
    command: &dyn Command,
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    if context
        .arguments()
        .first()
        .is_some_and(|first| first == "--help")
    {
        let help = command
            .manual()
            .short_help(command.name(), command.summary());
        return Ok(CommandResult::success(help));
    }
    command.run(context)
}
