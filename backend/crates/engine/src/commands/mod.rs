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

/// Commande du terminal.
pub trait Command {
    fn name(&self) -> &'static str;

    /// Une ligne, en français.
    fn summary(&self) -> &'static str;

    fn manual(&self) -> &Manual;

    fn run(&self, context: &mut CommandContext<'_>) -> CommandResult;
}
