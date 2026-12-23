use super::command_scope::{CommandScope, SavedVariables};
use super::line::Line;
use super::place::Place;
use super::redirection::{Redirected, reason};
use super::script::{Launch, check_stopper};
use super::script_call::ScriptCall;
use super::stream::{Destination, Streams};
use crate::commands::{Command, CommandCall, CommandContext, CommandResult, launch, program_at};
use crate::events::GameEvent;
use crate::limits::cost;
use crate::shell::expansion::expand_words;
use crate::shell::output::{cost_of_truncation, truncated};
use crate::shell::session::ShellState;
use crate::shell::stop::Stop;
use crate::shell::syntax::SimpleCommand;
use crate::text::cut;
use crate::vfs::{Vfs, VfsError};

/// Caractères gardés du nom d'une commande dans son événement : le plus long chemin possible. Le journal garde des
/// milliers de noms, et le joueur en choisit la longueur.
const MAX_NAME_LENGTH: u64 = 4096;

/// Ce que désigne le premier mot d'une commande.
enum Program<'a, 'c> {
    Command(&'a dyn Command),
    Script(ScriptCall<'c>),
    /// Introuvable : la réponse de bash.
    Missing(CommandResult),
}

/// Fin d'une commande.
enum Launched {
    /// Son résultat reste à montrer.
    Command(CommandResult),
    /// Un script a tout montré lui-même ; il ne reste que son code.
    Script(u8),
}

impl<'a> Line<'a> {
    /// Exécute une commande simple, dans l'ordre de bash : ses mots, ses redirections, puis ses affectations.
    pub(super) fn run_command(
        &mut self,
        shell: &mut ShellState,
        command: &SimpleCommand,
        streams: Streams<'_>,
        place: Place<'_>,
    ) -> Result<u8, Stop> {
        self.enter_command(command.line, place)?;
        let mut scope = CommandScope::new(self, shell, place, &streams.stderr);
        let words = expand_words(&command.words, &mut scope)?;
        check_stopper(&words, place)?;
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
            is_run_by_program: false,
            pipe: place.pipe(),
            nesting: place.nesting(),
        };
        let launched = assigned.and_then(|()| self.launch(name, call, shell, &redirected, place));
        saved.restore(shell);
        match launched? {
            Launched::Command(result) => {
                let status = self.show(name, &result, &redirected, place);
                if let Some(signal) = self.context.stack.killing_signal() {
                    return Err(Stop::ShellKilled(signal));
                }
                if result.ends_shell() {
                    return Err(Stop::Exit(status));
                }
                Ok(status)
            }
            Launched::Script(status) => Ok(status),
        }
    }

    fn launch(
        &mut self,
        name: &str,
        call: CommandCall<'_>,
        shell: &mut ShellState,
        redirected: &Redirected,
        place: Place<'_>,
    ) -> Result<Launched, Stop> {
        // Le nom est lu pour chercher le programme, puis recopié dans l'événement et dans le message.
        let copied = 3 * cost::measured(name.len());
        let followed = if name.contains('/') {
            cost::path(name)
        } else {
            0
        };
        self.context.work.note_uncounted(copied + followed);
        let program = self.find_program(name, call.arguments, shell)?;
        let shown = cut(name, MAX_NAME_LENGTH).unwrap_or(name).to_owned();
        self.context
            .events
            .emit(GameEvent::CommandRun { name: shown });
        Ok(match program {
            Program::Command(command) => {
                let mut context = CommandContext::new(call, shell, self.context.reborrow());
                Launched::Command(launch(command, &mut context)?)
            }
            Program::Script(script) => {
                let launch = Launch {
                    stdin: call.stdin,
                    is_stdin_terminal: call.is_stdin_terminal,
                    redirected,
                    place,
                };
                Launched::Script(self.run_script(script, shell, launch)?)
            }
            Program::Missing(refusal) => Launched::Command(refusal),
        })
    }

    /// Montre le résultat d'une commande et rend son code. À l'écran, les erreurs précèdent la sortie ; ailleurs, elles
    /// la suivent.
    fn show(
        &mut self,
        name: &str,
        result: &CommandResult,
        redirected: &Redirected,
        place: Place<'_>,
    ) -> u8 {
        let is_on_screen = matches!(redirected.stdout, Destination::Screen);
        if is_on_screen {
            if result.clears_screen() {
                self.screen.clear();
                self.show_errors(result, redirected, place)
            } else {
                let errors = self.show_errors(result, redirected, place);
                errors.and(self.show_output(name, result, redirected, place))
            }
        } else {
            let output = self.show_output(name, result, redirected, place);
            output.and(self.show_errors(result, redirected, place))
        }
        .map_or(1, |()| result.exit_code())
    }

    fn show_output(
        &mut self,
        name: &str,
        result: &CommandResult,
        redirected: &Redirected,
        place: Place<'_>,
    ) -> Result<(), VfsError> {
        let stdout = &redirected.stdout;
        if self.loses(stdout) {
            return Ok(());
        }
        let work = cost_of_truncation(result.stdout());
        self.context.work.note_uncounted(work);
        let written = self.write(&truncated(result.stdout()), stdout);
        if let Err(error) = written {
            let command = if name == "echo" { "bash: echo" } else { name };
            let message = format!("{command}: write error: {}", reason(error));
            self.report(&message, &redirected.stderr, place);
        }
        written
    }

    fn show_errors(
        &mut self,
        result: &CommandResult,
        redirected: &Redirected,
        place: Place<'_>,
    ) -> Result<(), VfsError> {
        if result.stderr().is_empty() {
            return Ok(());
        }
        self.write_situated(result.stderr(), &redirected.stderr, place)
    }

    /// Ce que désigne un nom : une commande, ou le chemin d'un programme ou d'un script.
    fn find_program<'c>(
        &self,
        name: &'c str,
        arguments: &'c [String],
        shell: &ShellState,
    ) -> Result<Program<'a, 'c>, Stop> {
        let registry = self.context.registry;
        if let Some(command) = registry.get(name) {
            return Ok(Program::of(command, arguments));
        }
        if let Some(unported) = registry.unported(name) {
            return Err(Stop::Unported(unported));
        }
        if !name.contains('/') {
            return Ok(Program::Missing(not_found(name)));
        }
        let path = Vfs::resolve(shell.directory(), name, shell.home());
        let files = self.context.world.host(shell.host()).files();
        if name.ends_with('/') {
            return Ok(Program::Missing(not_a_program(name, &path, files, shell)));
        }
        let steps = files.steps();
        let program = program_at(&path, registry, files);
        let walked = files.steps() - steps;
        let Some(program) = program else {
            return Ok(Program::Script(ScriptCall::File {
                program: None,
                file: name,
                arguments,
            }));
        };
        if let Some(unported) = registry.unported(program) {
            return Err(Stop::Unported(unported));
        }
        let command = registry.get(program);
        let found = command.map_or_else(
            || Program::Missing(not_found(name)),
            |command| Program::of(command, arguments),
        );
        if !matches!(found, Program::Script(_)) {
            // Le moteur TypeScript cherche d'abord un script à lancer, puis la commande.
            files.count_steps(walked);
        }
        Ok(found)
    }
}

impl<'a, 'c> Program<'a, 'c> {
    /// `command`, ou le script qu'elle demande d'exécuter.
    fn of(command: &'a dyn Command, arguments: &'c [String]) -> Self {
        let script = ScriptCall::read(command.name(), arguments);
        script.map_or(Self::Command(command), Self::Script)
    }
}

/// `./f/` : un tel nom ne peut désigner qu'un dossier. Comme dans le moteur TypeScript, le chemin est vérifié, puis lu.
fn not_a_program(name: &str, path: &str, files: &Vfs, shell: &ShellState) -> CommandResult {
    let who = shell.credentials();
    let checked = files.check_trailing_slash(name, path, who);
    let (error, status) = match checked.and_then(|()| files.stat(path, who)) {
        Ok(_) => (VfsError::IsADirectory, 126),
        Err(VfsError::NotADirectory) if checked.is_err() => (VfsError::NotADirectory, 126),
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
