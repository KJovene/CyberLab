use super::execution::Line;
use super::output::ExecOutput;
use super::session::Session;
use super::syntax::{Script, parse};
use crate::commands::{CommandRegistry, LineContext};
use crate::events::{EventLog, FULL_LOG_MESSAGE};
use crate::limits::{Budget, Interruption, LineWork};
use crate::mission::Game;
use crate::world::World;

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

/// Interprète des lignes du terminal. Il ne connaît que les commandes : l'état du joueur est dans sa `Session`.
pub(crate) struct Shell {
    registry: CommandRegistry,
}

impl Shell {
    pub(crate) fn new(registry: CommandRegistry) -> Self {
        Self { registry }
    }

    /// Exécute une ligne dans `session`. Une ligne blanche ne doit pas arriver ici.
    pub(crate) fn execute(
        &self,
        input: Input<'_>,
        session: &mut Session,
        world: &mut World,
        events: &mut EventLog,
        game: &Game,
        budget: &dyn Budget,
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
        let ignores_full_log = events.is_full();
        if ignores_full_log && !script.as_ref().is_ok_and(|s| self.is_game_command(s)) {
            session.shell_mut().set_last_status(1);
            let output = ExecOutput::refusal(FULL_LOG_MESSAGE.to_owned(), 1);
            return Ok(Executed {
                output,
                line: Some(line),
            });
        }
        session.record(line.clone());
        let output = match script {
            Err(error) => {
                session.shell_mut().set_last_status(2);
                ExecOutput::refusal(error.to_string(), 2)
            }
            Ok(script) => {
                let mut work = LineWork::new(events);
                let (shell, history) = session.shell_and_history();
                let context = LineContext {
                    registry: &self.registry,
                    world,
                    events,
                    game,
                    history,
                    budget,
                    work: &mut work,
                };
                Line::new(context, ignores_full_log).run(&script, shell)?
            }
        };
        let output = if is_recalled {
            output.after_recalled_line(&line)
        } else {
            output
        };
        Ok(Executed {
            output,
            line: Some(line),
        })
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
