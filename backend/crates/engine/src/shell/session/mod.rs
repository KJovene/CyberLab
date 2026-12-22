//! Ce que le terminal garde d'une ligne à l'autre.

mod environment;
mod state;
#[cfg(test)]
mod tests;

pub use environment::Environment;
pub(crate) use environment::SavedVariable;
pub(crate) use state::ShellState;

use super::History;
use crate::world::World;

/// Session du joueur : son shell et les lignes qu'il a tapées.
#[derive(Debug)]
pub(crate) struct Session {
    shell: ShellState,
    history: History,
}

impl Session {
    /// Session du joueur sur sa machine.
    pub(crate) fn of_player(world: &World) -> Self {
        Self {
            shell: ShellState::log_in(world, world.attacker(), world.player()),
            history: History::default(),
        }
    }

    pub(crate) fn prompt(&self, world: &World) -> String {
        self.shell.prompt(world)
    }

    pub(crate) fn history(&self) -> &History {
        &self.history
    }

    /// Shell de connexion du joueur : son identité et son dossier personnel.
    pub(crate) fn login(&self) -> &ShellState {
        &self.shell
    }

    pub(super) fn record(&mut self, line: String) {
        self.history.record(line);
    }

    pub(super) fn shell_mut(&mut self) -> &mut ShellState {
        &mut self.shell
    }

    /// Le shell où une ligne s'exécute, et l'historique qu'elle peut lire.
    pub(super) fn shell_and_history(&mut self) -> (&mut ShellState, &History) {
        (&mut self.shell, &self.history)
    }
}
