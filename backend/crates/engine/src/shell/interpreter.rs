use std::rc::Rc;

use super::execution::Line;
use super::output::ExecOutput;
use super::session::{OpenProgram, Reply, Session};
use super::syntax::{Script, parse};
use crate::commands::{CommandCall, CommandContext, CommandRegistry, CommandResult, LineContext};
use crate::events::{EventLog, FULL_LOG_MESSAGE};
use crate::limits::{Budget, Interruption, LineWork};
use crate::mission::Game;
use crate::text::is_blank;
use crate::world::{Signal, World};

/// Ligne à exécuter.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Input<'l> {
    /// Tapée par le joueur : elle peut rappeler l'historique (`!!`).
    Typed(&'l str),
    /// Lue dans le journal d'une partie : elle a déjà été développée.
    Replayed(&'l str),
}

/// Ligne traitée.
#[derive(Debug)]
pub(crate) struct Executed {
    pub(crate) output: ExecOutput,
    /// Ligne à noter dans le journal, telle qu'exécutée ; `None` si rien ne l'a été.
    pub(crate) line: Option<String>,
}

/// La partie autour du terminal.
struct Surroundings<'a> {
    world: &'a mut World,
    events: &'a mut EventLog,
    game: &'a Game,
    budget: &'a dyn Budget,
}

impl Surroundings<'_> {
    /// Début d'une ligne : ce que cron ou un service doit relancer revient, et la lecture des crontabs lui est comptée.
    /// Les chemins alors parcourus ne le sont pas.
    fn start_line(&mut self) -> LineWork {
        let mut work = LineWork::new(self.events);
        let mut charge = |characters| work.charge_text(characters);
        for event in self.world.respawn_due(&mut charge) {
            self.events.emit(event);
        }
        work
    }
}

/// Interprète des lignes du terminal. Il ne connaît que les commandes : l'état du joueur est dans sa `Session`.
pub(crate) struct Shell {
    registry: CommandRegistry,
}

impl Shell {
    pub(crate) fn new(registry: CommandRegistry) -> Self {
        Self { registry }
    }

    /// Traite une ligne : le programme ouvert dans `session` la lit, ou le shell l'exécute. Une ligne blanche ne doit
    /// arriver ici que pour un programme.
    pub(crate) fn execute(
        &self,
        input: Input<'_>,
        session: &mut Session,
        world: &mut World,
        events: &mut EventLog,
        game: &Game,
        budget: &dyn Budget,
    ) -> Result<Executed, Interruption> {
        let mut surroundings = Surroundings {
            world,
            events,
            game,
            budget,
        };
        if let Some(program) = session.take_program() {
            let (Input::Typed(line) | Input::Replayed(line)) = input;
            let output = self.answer(program, line, session, &mut surroundings)?;
            return Ok(Executed {
                output,
                line: Some(line.to_owned()),
            });
        }
        self.run(input, session, &mut surroundings)
    }

    /// Exécute une ligne tapée à l'invite du shell.
    fn run(
        &self,
        input: Input<'_>,
        session: &mut Session,
        surroundings: &mut Surroundings<'_>,
    ) -> Result<Executed, Interruption> {
        let (line, is_recalled) = match input {
            Input::Replayed(line) => (line.to_owned(), false),
            Input::Typed(line) => match session.history().expand(line) {
                Ok(expanded) => (expanded.line, expanded.changed),
                Err(error) => {
                    let output = ExecOutput::refusal(error.to_string(), 1);
                    return Ok(Executed { output, line: None });
                }
            },
        };
        let script = parse(&line);
        // Journal plein : seule une commande du jeu seule sur sa ligne s'exécute encore.
        let ignores_full_log = surroundings.events.is_full();
        if ignores_full_log && !script.as_ref().is_ok_and(|s| self.is_game_command(s)) {
            return Ok(Executed {
                output: refuse_for_full_log(session),
                line: Some(line),
            });
        }
        session.record(line.clone());
        let output = match script {
            Err(error) => {
                session.set_last_status(2);
                ExecOutput::refusal(error.to_string(), 2)
            }
            Ok(script) => {
                let mut work = surroundings.start_line();
                let borrowed = session.borrow();
                let context = LineContext {
                    registry: &self.registry,
                    world: surroundings.world,
                    events: surroundings.events,
                    game: surroundings.game,
                    history: borrowed.history,
                    stack: borrowed.stack,
                    budget: surroundings.budget,
                    work: &mut work,
                };
                let output = Line::new(context, ignores_full_log).run(&script, borrowed.shell);
                session.settle();
                output?
            }
        };
        let output = if is_recalled {
            output.after_recalled_line(&line)
        } else {
            output
        };
        Ok(Executed {
            output: output.before_masked_input(session.is_input_masked()),
            line: Some(line),
        })
    }

    /// Donne une ligne au programme qui l'attend.
    fn answer(
        &self,
        program: OpenProgram,
        line: &str,
        session: &mut Session,
        surroundings: &mut Surroundings<'_>,
    ) -> Result<ExecOutput, Interruption> {
        if surroundings.events.is_full() && !is_blank(line) {
            session.reopen_program(program);
            return Ok(refuse_for_full_log(session));
        }
        let OpenProgram {
            mode,
            credentials,
            nesting,
        } = program;
        let mut work = surroundings.start_line();
        let borrowed = session.borrow();
        let own = borrowed.shell.replace_credentials(Rc::clone(&credentials));
        let call = CommandCall {
            arguments: &[],
            stdin: "",
            is_stdin_terminal: true,
            is_alone_on_line: true,
            is_in_subshell: false,
            is_run_by_program: false,
            pipe: None,
            nesting,
        };
        let line_context = LineContext {
            registry: &self.registry,
            world: surroundings.world,
            events: surroundings.events,
            game: surroundings.game,
            history: borrowed.history,
            stack: borrowed.stack,
            budget: surroundings.budget,
            work: &mut work,
        };
        let mut context = CommandContext::new(call, borrowed.shell, line_context);
        let reply = mode.handle(line, &mut context);
        borrowed.shell.replace_credentials(own);
        let killing_signal = borrowed.stack.killing_signal();
        let output = match reply {
            Err(Interruption::Budget) => return Err(Interruption::Budget),
            // Le programme s'arrête ; `$?` reste celui d'avant.
            Err(stop) => ExecOutput::refusal(stop.to_string(), 1),
            Ok(Reply::Waiting(result, mode)) => {
                session.reopen_program(OpenProgram {
                    mode,
                    credentials,
                    nesting,
                });
                ExecOutput::of_program(&result)
            }
            Ok(Reply::Finished(result)) => {
                let output = finished_output(&result, killing_signal);
                session.set_last_status(output.exit_code());
                output
            }
        };
        session.settle();
        surroundings.budget.check()?;
        Ok(output.before_masked_input(session.is_input_masked()))
    }

    /// `submit …` ou `hint`, seule, sans guillemet autour du nom ni développement.
    fn is_game_command(&self, script: &Script) -> bool {
        let Some(command) = script.lone_command() else {
            return false;
        };
        let is_literal = |raw: &str| !raw.contains(['`', '$']);
        let name = command.words.first().map(|word| word.raw());
        let program = name.and_then(|name| self.registry.get(name));
        program.is_some_and(|program| program.runs_with_full_log())
            && command.words.iter().all(|word| is_literal(word.raw()))
    }
}

/// Le journal des événements est plein : la ligne n'est pas exécutée.
fn refuse_for_full_log(session: &mut Session) -> ExecOutput {
    session.set_last_status(1);
    ExecOutput::refusal(FULL_LOG_MESSAGE.to_owned(), 1)
}

/// Sortie d'un programme fini. `signal` : celui par lequel il a tué son propre shell.
fn finished_output(result: &CommandResult, signal: Option<Signal>) -> ExecOutput {
    let output = ExecOutput::of_program(result);
    match signal {
        Some(signal) => output.followed_by_error(signal.description(), signal.death_status()),
        None => output,
    }
}
