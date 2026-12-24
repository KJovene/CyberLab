//! Programmes qui lisent eux-mêmes les lignes tapées, comme `su` qui attend un mot de passe.

use crate::commands::{CommandContext, CommandResult};
use crate::limits::Interruption;

/// Programme ouvert dans le terminal. Chaque ligne tapée lui est donnée, vide comprise, au lieu d'être exécutée : elle est
/// journalisée, mais n'entre pas dans l'historique.
pub(crate) trait Mode {
    /// Invite affichée devant la saisie.
    fn prompt(&self) -> String;

    /// La saisie est un mot de passe : ni affichée, ni gardée ailleurs que dans le journal.
    fn is_masked(&self) -> bool;

    /// Répond à une ligne, avec l'identité et le shell de la commande qui l'a ouvert.
    fn handle(
        self: Box<Self>,
        line: &str,
        context: &mut CommandContext<'_>,
    ) -> Result<Reply, Interruption>;

    /// Le même programme, au même point : une ligne annulée le rend.
    fn copy(&self) -> Box<dyn Mode>;

    /// Ctrl+C : le programme s'arrête, sauf s'il se rend lui-même.
    fn interrupt(self: Box<Self>) -> Option<Box<dyn Mode>> {
        None
    }
}

impl Clone for Box<dyn Mode> {
    fn clone(&self) -> Self {
        self.as_ref().copy()
    }
}

/// Réponse d'un programme à une ligne.
pub(crate) enum Reply {
    /// Il est fini : son code devient `$?`.
    Finished(CommandResult),
    /// Il attend une autre ligne.
    Waiting(CommandResult, Box<dyn Mode>),
}
