//! Ce que le terminal garde d'une ligne à l'autre.

mod authentications;
mod environment;
mod frame;
mod line_start;
mod modes;
mod stack;
mod state;
#[cfg(test)]
mod tests;

pub(crate) use authentications::Authentications;
pub use environment::Environment;
pub(crate) use environment::SavedVariable;
pub(crate) use frame::NewShell;
pub(crate) use line_start::SessionStart;
pub(crate) use modes::{Mode, Reply};
pub(super) use stack::OpenProgram;
pub(crate) use stack::ShellStack;
pub(crate) use state::ShellState;

use super::History;
use crate::world::World;
use stack::{ShellChange, WaitingShell};

/// Session du joueur : ses shells ouverts l'un dans l'autre et les lignes qu'il a tapées.
pub(crate) struct Session {
    /// Celui du dessus, où les lignes s'exécutent.
    shell: ShellState,
    stack: ShellStack,
    history: History,
}

/// Ce qu'une ligne emprunte à la session.
pub(super) struct Borrowed<'s> {
    pub(super) shell: &'s mut ShellState,
    pub(super) stack: &'s mut ShellStack,
    pub(super) history: &'s History,
}

impl Session {
    /// Ouvre le terminal du joueur sur sa machine.
    pub(crate) fn of_player(world: &mut World) -> Self {
        let shell = ShellState::of_player(world);
        let mut stack = ShellStack::default();
        stack.depths.extend(shell.processes().map(|pid| (pid, 0)));
        Self {
            shell,
            stack,
            history: History::default(),
        }
    }

    /// Invite de la prochaine ligne : celle du programme qui la lira, ou du shell.
    pub(crate) fn prompt(&self, world: &World) -> String {
        match &self.stack.program {
            Some(program) => program.mode.prompt(),
            None => self.shell.prompt(world),
        }
    }

    /// Un programme lira la prochaine ligne.
    pub(crate) fn is_program_open(&self) -> bool {
        self.stack.program.is_some()
    }

    /// La prochaine ligne est un mot de passe.
    pub(crate) fn is_input_masked(&self) -> bool {
        let program = self.stack.program.as_ref();
        program.is_some_and(|program| program.mode.is_masked())
    }

    pub(crate) fn history(&self) -> &History {
        &self.history
    }

    /// Shell de connexion du joueur : son identité et son dossier personnel, quels que soient les shells ouverts depuis.
    pub(crate) fn login(&self) -> &ShellState {
        let first = self.stack.waiting.first();
        first.map_or(&self.shell, |waiting| &waiting.shell)
    }

    pub(super) fn record(&mut self, line: String) {
        self.history.record(line);
    }

    /// `$?`
    pub(super) fn set_last_status(&mut self, status: u8) {
        self.shell.set_last_status(status);
    }

    pub(super) fn borrow(&mut self) -> Borrowed<'_> {
        Borrowed {
            shell: &mut self.shell,
            stack: &mut self.stack,
            history: &self.history,
        }
    }

    /// Retire le programme qui lisait les lignes.
    pub(super) fn take_program(&mut self) -> Option<OpenProgram> {
        self.stack.program.take()
    }

    /// Ctrl+C : arrête le programme qui lisait les lignes, sauf s'il se rend lui-même ; faux s'il n'y en a pas.
    pub(crate) fn interrupt(&mut self) -> bool {
        let Some(program) = self.take_program() else {
            return false;
        };
        let OpenProgram {
            mode,
            credentials,
            nesting,
        } = program;
        if let Some(mode) = mode.interrupt() {
            self.reopen_program(OpenProgram {
                mode,
                credentials,
                nesting,
            });
        }
        true
    }

    pub(super) fn reopen_program(&mut self, program: OpenProgram) {
        self.stack.program = Some(program);
    }

    /// Passe dans le shell que la ligne a ouvert, ou dans celui qui attendait la fin de ceux qu'elle a fermés. `$?` les
    /// suit.
    pub(super) fn settle(&mut self) {
        let status = self.shell.last_status();
        match self.stack.change.take() {
            None => return,
            Some(ShellChange::Open(shell)) => {
                let waiting = WaitingShell {
                    shell: std::mem::replace(&mut self.shell, shell),
                    authentications: std::mem::take(&mut self.stack.authentications),
                };
                self.stack.waiting.push(waiting);
                let depth = self.stack.waiting.len();
                let processes = self.shell.processes();
                self.stack.depths.extend(processes.map(|pid| (pid, depth)));
            }
            Some(ShellChange::Close { depth, .. }) => {
                self.stack.waiting.truncate(depth);
                self.stack.depths.retain(|_, known| *known < depth);
                if let Some(below) = self.stack.waiting.pop() {
                    self.shell = below.shell;
                    self.stack.authentications = below.authentications;
                }
            }
        }
        self.shell.set_last_status(status);
    }
}
