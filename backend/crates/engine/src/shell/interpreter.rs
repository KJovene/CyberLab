use super::error::{LineError, Unported};
use super::history::recalls_history;
use super::lexer::{Word, split_words};
use super::output::{ExecOutput, Screen};
use crate::commands::{Command, CommandContext, CommandRegistry, CommandResult, launch};
use crate::events::{EventLog, FULL_LOG_MESSAGE, GameEvent};
use crate::limits::{Budget, Interruption, LineLimits};
use crate::mission::Game;
use crate::session::Session;
use crate::world::World;

/// Mots que bash comprend lui-même en tête de commande.
const KEYWORDS: [&str; 19] = [
    "for", "do", "done", "while", "until", "if", "then", "else", "elif", "fi", "case", "esac",
    "select", "function", "time", "coproc", "{", "}", "!",
];
/// Mots d'une commande, son nom compris.
const MAX_WORDS: usize = 4096;

/// Commande à lancer : la seule forme de ligne portée.
#[derive(Debug)]
struct SimpleCommand {
    name: String,
    arguments: Vec<String>,
    /// Acceptée même si le journal des événements est plein.
    runs_with_full_log: bool,
}

/// Interprète des lignes du terminal. Il ne connaît que les commandes : l'état du joueur est dans sa `Session`.
pub(crate) struct Shell {
    registry: CommandRegistry,
}

impl Shell {
    pub(crate) fn new(registry: CommandRegistry) -> Self {
        Self { registry }
    }

    /// Exécute une ligne tapée dans `session`.
    pub(crate) fn execute(
        &self,
        line: &str,
        session: &mut Session,
        world: &mut World,
        events: &mut EventLog,
        game: &Game,
        budget: &dyn Budget,
    ) -> Result<ExecOutput, Interruption> {
        let command = self.parse(line);
        let is_always_run = matches!(&command, Ok(Some(command)) if command.runs_with_full_log);
        if events.is_full() && !is_always_run {
            return Ok(ExecOutput::refusal(FULL_LOG_MESSAGE.to_owned(), 1));
        }
        let command = match command {
            Ok(Some(command)) => command,
            Ok(None) => return Ok(ExecOutput::empty()),
            Err(error) => return Ok(error.into()),
        };
        events.emit(GameEvent::CommandRun {
            name: command.name.clone(),
        });
        let limits = LineLimits::new(budget);
        let result = match self.registry.get(&command.name) {
            Some(program) => {
                let arguments = &command.arguments;
                let registry = &self.registry;
                let mut context =
                    CommandContext::new(arguments, registry, session, world, events, game, &limits);
                launch(program, &mut context)?
            }
            None => not_found(&command.name),
        };
        limits.check_budget()?;

        let mut screen = Screen::default();
        // À l'écran, les erreurs d'une commande précèdent sa sortie.
        screen.print_error(result.stderr());
        screen.print(result.stdout());
        if events.is_full() && !is_always_run {
            screen.print_error(FULL_LOG_MESSAGE);
            return Ok(screen.into_output(1));
        }
        Ok(screen.into_output(result.exit_code()))
    }

    /// Commande d'une ligne, si elle n'utilise que ce qui est déjà porté ; `None` pour une ligne blanche.
    fn parse(&self, line: &str) -> Result<Option<SimpleCommand>, LineError> {
        if recalls_history(line) {
            return Err(Unported::History.into());
        }
        let words = split_words(line)?;
        let Some((name, arguments)) = words.split_first() else {
            return Ok(None);
        };
        if is_assignment(name.raw) {
            return Err(Unported::Assignment.into());
        }
        if KEYWORDS.contains(&name.raw) {
            return Err(Unported::Keyword(name.raw.to_owned()).into());
        }
        if words.len() > MAX_WORDS {
            return Err(LineError::TooManyWords(MAX_WORDS));
        }
        if name.text.contains('/') {
            return Err(Unported::CommandPath(name.text.clone()).into());
        }
        if self.registry.is_unported(&name.text) {
            return Err(Unported::Command(name.text.clone()).into());
        }
        Ok(Some(SimpleCommand {
            name: name.text.clone(),
            arguments: arguments.iter().map(|word| word.text.clone()).collect(),
            runs_with_full_log: self.runs_with_full_log(&words),
        }))
    }

    /// Le nom doit être écrit sans guillemets, et la ligne sans caractère de substitution.
    fn runs_with_full_log(&self, words: &[Word<'_>]) -> bool {
        let is_literal = |word: &Word<'_>| !word.raw.contains(['`', '$']);
        let command = words.first().and_then(|name| self.registry.get(name.raw));
        command.is_some_and(Command::runs_with_full_log) && words.iter().all(is_literal)
    }
}

fn not_found(name: &str) -> CommandResult {
    let message = format!(
        "bash: {name}: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles."
    );
    CommandResult::failure(message, 127)
}

/// `NOM=valeur` ou `NOM+=valeur`, sans guillemets avant le signe égal.
fn is_assignment(raw: &str) -> bool {
    let Some((name, _)) = raw.split_once('=') else {
        return false;
    };
    let name = name.strip_suffix('+').unwrap_or(name);
    !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}
