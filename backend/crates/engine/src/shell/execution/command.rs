use super::command_scope::{CommandScope, SavedVariables};
use super::line::Line;
use super::place::Place;
use super::redirection::{Redirected, reason};
use super::stream::{Destination, Streams};
use crate::commands::{Command, CommandCall, CommandContext, CommandResult, launch, program_at};
use crate::events::GameEvent;
use crate::shell::expansion::expand_words;
use crate::shell::output::truncated;
use crate::shell::session::ShellState;
use crate::shell::stop::{Stop, Unported};
use crate::shell::syntax::SimpleCommand;
use crate::text::cut;
use crate::vfs::{NodeKind, Vfs, VfsError};

/// Caractères gardés du nom d'une commande dans son événement : le plus long chemin possible. Le journal garde des
/// milliers de noms, et le joueur en choisit la longueur.
const MAX_NAME_LENGTH: u64 = 4096;

impl<'a> Line<'a> {
    /// Exécute une commande simple, dans l'ordre de bash : ses mots, ses redirections, puis ses affectations.
    pub(super) fn run_command(
        &mut self,
        shell: &mut ShellState,
        command: &SimpleCommand,
        streams: Streams<'_>,
        place: Place<'_>,
    ) -> Result<u8, Stop> {
        let mut scope = CommandScope::new(self, shell, place, &streams.stderr);
        let words = expand_words(&command.words, &mut scope)?;
        let Some(redirected) = scope.redirect(&command.redirects, &streams)? else {
            return Ok(1);
        };
        let Some((name, arguments)) = words.split_first() else {
            for assignment in &command.assignments {
                scope.assign(assignment)?;
            }
            return Ok(scope.status_without_command());
        };

        let mut saved = SavedVariables::default();
        let assigned = scope.assign_for_command(&command.assignments, &mut saved);
        let call = CommandCall {
            arguments,
            stdin: redirected.stdin.as_deref().unwrap_or(streams.stdin),
            is_stdin_terminal: place.is_stdin_terminal() && redirected.stdin.is_none(),
            is_alone_on_line: place.is_alone_on_line(),
            is_in_subshell: place.is_in_subshell(),
        };
        let result = assigned.and_then(|()| self.launch(name, call, shell));
        saved.restore(shell);
        Ok(self.show(name, &result?, &redirected))
    }

    fn launch(
        &mut self,
        name: &str,
        call: CommandCall<'_>,
        shell: &mut ShellState,
    ) -> Result<CommandResult, Stop> {
        let program = self.find_command(name, shell)?;
        let shown = cut(name, MAX_NAME_LENGTH).unwrap_or(name).to_owned();
        self.context
            .events
            .emit(GameEvent::CommandRun { name: shown });
        match program {
            Ok(program) => {
                let mut context = CommandContext::new(call, shell, self.context.reborrow());
                Ok(launch(program, &mut context)?)
            }
            Err(refusal) => Ok(refusal),
        }
    }

    /// Montre le résultat d'une commande et rend son code. À l'écran, les erreurs précèdent la sortie ; ailleurs, elles
    /// la suivent.
    fn show(&mut self, name: &str, result: &CommandResult, redirected: &Redirected) -> u8 {
        let is_on_screen = matches!(redirected.stdout, Destination::Screen);
        if is_on_screen {
            if result.clears_screen() {
                self.screen.clear();
                self.show_errors(result, redirected)
            } else {
                let errors = self.show_errors(result, redirected);
                errors.and(self.show_output(name, result, redirected))
            }
        } else {
            let output = self.show_output(name, result, redirected);
            output.and(self.show_errors(result, redirected))
        }
        .map_or(1, |()| result.exit_code())
    }

    fn show_output(
        &mut self,
        name: &str,
        result: &CommandResult,
        redirected: &Redirected,
    ) -> Result<(), VfsError> {
        let written = self.write(&truncated(result.stdout()), &redirected.stdout);
        if let Err(error) = written {
            let command = if name == "echo" { "bash: echo" } else { name };
            let message = format!("{command}: write error: {}", reason(error));
            self.report(&message, &redirected.stderr);
        }
        written
    }

    fn show_errors(
        &mut self,
        result: &CommandResult,
        redirected: &Redirected,
    ) -> Result<(), VfsError> {
        if result.stderr().is_empty() {
            return Ok(());
        }
        self.write_message(result.stderr(), &redirected.stderr)
    }

    /// Commande désignée par son nom, ou par le chemin de son programme ; sinon, la réponse de bash.
    fn find_command(
        &self,
        name: &str,
        shell: &ShellState,
    ) -> Result<Result<&'a dyn Command, CommandResult>, Stop> {
        let registry = self.context.registry;
        if let Some(command) = registry.get(name) {
            return Ok(Ok(command));
        }
        if registry.is_unported(name) {
            return Err(Unported::Command(name.to_owned()).into());
        }
        if !name.contains('/') {
            return Ok(Err(not_found(name)));
        }
        let path = Vfs::resolve(shell.directory(), name, shell.home());
        let files = self.context.world.host(shell.host()).files();
        if name.ends_with('/') {
            return Ok(Err(not_a_program(name, &path, files, shell)));
        }
        let program = program_at(&path, registry, files);
        let program = program.ok_or_else(|| Unported::Script(name.to_owned()))?;
        let command = registry.get(program).map(Ok);
        Ok(command.ok_or_else(|| Unported::Command(program.to_owned()))?)
    }
}

/// `./f/` : un tel nom ne peut désigner qu'un dossier.
fn not_a_program(name: &str, path: &str, files: &Vfs, shell: &ShellState) -> CommandResult {
    let (error, status) = match files.stat(path, shell.credentials()) {
        Ok(info) if info.kind() == NodeKind::Directory => (VfsError::IsADirectory, 126),
        Ok(_) => (VfsError::NotADirectory, 126),
        Err(_) => (VfsError::NotFound, 127),
    };
    CommandResult::failure(format!("bash: {name}: {error}"), status)
}

fn not_found(name: &str) -> CommandResult {
    let message = format!(
        "bash: {name}: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles."
    );
    CommandResult::failure(message, 127)
}
