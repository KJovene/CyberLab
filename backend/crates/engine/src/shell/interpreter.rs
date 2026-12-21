use super::error::{LineError, Unported};
use super::history::recalls_history;
use super::lexer::{Word, split_words};
use super::output::{ExecOutput, Screen};
use crate::commands::{Command, CommandContext, CommandRegistry, CommandResult};
use crate::events::{EventLog, FULL_LOG_MESSAGE, GameEvent};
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

/// Terminal du joueur.
pub(crate) struct Shell {
    registry: CommandRegistry,
    session: Session,
}

impl Shell {
    pub(crate) fn for_player(world: &World) -> Self {
        Self {
            registry: CommandRegistry::with_defaults(),
            session: Session::of_player(world),
        }
    }

    pub(crate) fn prompt(&self, world: &World) -> String {
        self.session.prompt(world)
    }

    /// Exécute une ligne tapée.
    pub(crate) fn execute(
        &self,
        line: &str,
        world: &mut World,
        events: &mut EventLog,
        game: &Game,
    ) -> ExecOutput {
        let command = self.parse(line);
        let is_always_run = matches!(&command, Ok(Some(command)) if command.runs_with_full_log);
        if events.is_full() && !is_always_run {
            return ExecOutput::refusal(FULL_LOG_MESSAGE.to_owned(), 1);
        }
        let command = match command {
            Ok(Some(command)) => command,
            Ok(None) => return ExecOutput::empty(),
            Err(error) => return error.into(),
        };
        let name = command.name.clone();
        events.emit(GameEvent::CommandRun { name });
        let mut context =
            CommandContext::new(&command.arguments, &self.session, world, events, game);
        let result = self.run(&command, &mut context);

        let mut screen = Screen::default();
        // À l'écran, les erreurs d'une commande précèdent sa sortie.
        screen.print_error(result.stderr());
        screen.print(result.stdout());
        if events.is_full() && !is_always_run {
            screen.print_error(FULL_LOG_MESSAGE);
            return screen.into_output(1);
        }
        screen.into_output(result.exit_code())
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

    fn run(&self, command: &SimpleCommand, context: &mut CommandContext<'_>) -> CommandResult {
        let name = &command.name;
        let Some(program) = self.registry.get(name) else {
            let message = format!(
                "bash: {name}: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles."
            );
            return CommandResult::failure(message, 127);
        };
        if command
            .arguments
            .first()
            .is_some_and(|first| first == "--help")
        {
            let help = program.manual().short_help(name, program.summary());
            return CommandResult::success(help);
        }
        program.run(context)
    }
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
