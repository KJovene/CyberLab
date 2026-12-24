//! Scripts : `bash f`, `bash -c texte`, `./f`, `source f`. Le shell les exécute lui-même, avec les limites de la ligne
//! qui les lance.

use super::line::Line;
use super::place::Place;
use super::redirection::Redirected;
use super::script_call::ScriptCall;
use super::script_file::{ScriptFile, Unreadable, check_length};
use super::script_frame::{ScriptFrame, short_name};
use super::stream::Streams;
use crate::commands::{interactive_shell, missing_file};
use crate::events::GameEvent;
use crate::limits::{Interruption, LimitExceeded, cost};
use crate::shell::expansion::Parameters;
use crate::shell::session::ShellState;
use crate::shell::stop::Stop;
use crate::shell::syntax::{ScriptError, ScriptReader};
use crate::vfs::VfsError;
use crate::world::ScriptStart;

/// Commandes de tous les scripts d'une ligne tapée.
const MAX_COMMANDS: u64 = 10_000;
const COMMAND_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre de commandes exécutées par les scripts",
    MAX_COMMANDS,
);
/// Commandes internes qui changent le déroulement d'un script et ne sont pas simulées : exécuter la suite sans elles
/// donnerait un faux résultat. `set -e` les rejoint, pas `set` seul.
const STOPPERS: [&str; 15] = [
    "shift",
    "read",
    "return",
    "local",
    "declare",
    "typeset",
    "readonly",
    "trap",
    "eval",
    "exec",
    "getopts",
    "let",
    "wait",
    "mapfile",
    "readarray",
];
/// Travail de garder un argument, en plus de sa copie.
const ARGUMENT_COST: u64 = 5;
/// Code d'un script arrêté par sa syntaxe ou par une commande non simulée.
const STOPPED: u8 = 2;

/// Avec quoi un script s'exécute : ce que la commande qui le lance avait elle-même.
#[derive(Clone, Copy)]
pub(super) struct Launch<'c> {
    pub(super) stdin: &'c str,
    pub(super) is_stdin_terminal: bool,
    pub(super) redirected: &'c Redirected,
    pub(super) place: Place<'c>,
}

/// Texte d'un script, prêt à être exécuté.
struct ScriptText<'c> {
    text: &'c str,
    /// Nom dans ses messages, s'ils en ont un.
    name: Option<&'c str>,
    /// Début de ses erreurs de syntaxe.
    syntax_name: &'c str,
    parameters: &'c Parameters,
    is_in_subshell: bool,
}

impl Line<'_> {
    /// Commande de plus dans un script : sa ligne devient celle des messages.
    pub(super) fn enter_command(&mut self, line: u64, place: Place<'_>) -> Result<(), Stop> {
        if !place.is_in_script() {
            return Ok(());
        }
        place.go_to(line);
        self.script_commands += 1;
        if self.script_commands > MAX_COMMANDS {
            return Err(COMMAND_LIMIT.into());
        }
        Ok(())
    }

    pub(super) fn run_script(
        &mut self,
        call: ScriptCall<'_>,
        shell: &mut ShellState,
        launch: Launch<'_>,
    ) -> Result<u8, Stop> {
        match call {
            ScriptCall::Input { program, arguments } => {
                if launch.is_stdin_terminal {
                    return Ok(self.refuse(&interactive_shell(program), 2, launch));
                }
                let text = launch.stdin;
                if let Err(error) = check_length(text, &mut self.expansion_work.reading)? {
                    let source = format!("{program}: entrée standard");
                    return Ok(self.refuse_text(&source, error, launch));
                }
                // Le script lui-même a tout lu : ses commandes n'ont plus d'entrée.
                let launch = Launch {
                    stdin: "",
                    ..launch
                };
                launch.place.check_script_depth()?;
                self.run_child(text, program, arguments, shell, launch)
            }
            ScriptCall::Text {
                program,
                text,
                zero,
                arguments,
            } => {
                if let Err(error) = check_length(text, &mut self.expansion_work.reading)? {
                    return Ok(self.refuse_text(&format!("{program}: -c"), error, launch));
                }
                launch.place.check_script_depth()?;
                self.run_child(text, zero, arguments, shell, launch)
            }
            ScriptCall::File {
                program,
                file,
                arguments,
            } => {
                let is_executed = program.is_none();
                let script = match self.read_script(file, is_executed, shell)? {
                    Ok(script) => script,
                    Err(error) => {
                        return Ok(if let Some(program) = program {
                            self.refuse_text(&format!("{program}: {file}"), error, launch)
                        } else {
                            self.refuse(&format!("bash: {file}: {error}"), error.status(), launch)
                        });
                    }
                };
                if is_executed && let Err(message) = script.check_interpreter(file) {
                    return Ok(self.refuse(&message, 126, launch));
                }
                launch.place.check_script_depth()?;
                let ScriptFile { path, text } = script;
                self.between_marks(path, shell, launch.place, |line, shell| {
                    line.run_child(&text, file, arguments, shell, launch)
                })
            }
            ScriptCall::Source { command, arguments } => {
                self.source(command, arguments, shell, launch)
            }
        }
    }

    fn source(
        &mut self,
        command: &str,
        arguments: &[String],
        shell: &mut ShellState,
        launch: Launch<'_>,
    ) -> Result<u8, Stop> {
        let arguments = match arguments {
            [first, rest @ ..] if first == "--" => rest,
            arguments => arguments,
        };
        let Some((file, arguments)) = arguments.split_first() else {
            return Ok(self.refuse(&missing_file(command), 2, launch));
        };
        let script = match self.read_script(file, false, shell)? {
            Ok(script) => script,
            Err(Unreadable::File(VfsError::IsADirectory)) => {
                let message = format!("bash: {command}: {file}: is a directory");
                return Ok(self.refuse(&message, 1, launch));
            }
            Err(error) => return Ok(self.refuse(&format!("bash: {file}: {error}"), 1, launch)),
        };
        let place = launch.place;
        place.check_script_depth()?;
        // Sans argument, `$1` reste celui de l'appelant.
        self.charge_parameters(arguments)?;
        let own_parameters = (!arguments.is_empty())
            .then(|| Parameters::of_script(place.parameters().zero().clone(), arguments));
        // Lu à l'invite, le fichier garde les messages de bash.
        let name = place.is_in_script().then_some(file.as_str());
        let prompt_name = format!("bash: {}", short_name(file));
        let script_text = ScriptText {
            text: &script.text,
            name,
            syntax_name: name.unwrap_or(&prompt_name),
            parameters: own_parameters.as_ref().unwrap_or(place.parameters()),
            is_in_subshell: place.is_in_subshell(),
        };
        self.between_marks(script.path, shell, place, |line, shell| {
            line.run_text(script_text, shell, launch)
        })
    }

    /// Exécute un script dans un shell fils, dont rien ne ressort que sa sortie et son code.
    fn run_child(
        &mut self,
        text: &str,
        name: &str,
        arguments: &[String],
        shell: &ShellState,
        launch: Launch<'_>,
    ) -> Result<u8, Stop> {
        // Après `bash -c texte`, le joueur choisit ce nom.
        self.context.work.note_uncounted(cost::measured(name.len()));
        self.charge_parameters(arguments)?;
        let parameters = Parameters::of_script(name, arguments);
        let script = ScriptText {
            text,
            name: Some(name),
            syntax_name: name,
            parameters: &parameters,
            is_in_subshell: true,
        };
        let mut child = shell.child(self.context.work)?;
        match self.run_text(script, &mut child, launch) {
            Err(Stop::Exit(status)) => Ok(status),
            other => other,
        }
    }

    /// Compte la copie des arguments d'un script.
    fn charge_parameters(&mut self, arguments: &[String]) -> Result<(), Interruption> {
        let costs = arguments
            .iter()
            .map(|argument| ARGUMENT_COST + cost::measured(argument.len()));
        self.context.work.charge_uncounted(costs.sum())
    }

    /// Note le début et la fin d'un script lu dans un fichier : ce qui se passe entre les deux vient de lui.
    fn between_marks(
        &mut self,
        path: String,
        shell: &mut ShellState,
        place: Place<'_>,
        run: impl FnOnce(&mut Self, &mut ShellState) -> Result<u8, Stop>,
    ) -> Result<u8, Stop> {
        let host = self.context.world.host(shell.host()).ip().to_owned();
        let user = shell.credentials().user().to_owned();
        self.context.events.emit(GameEvent::ScriptRun {
            host: host.clone(),
            path: path.clone(),
            user: user.clone(),
        });
        // Script lancé depuis l'invite : ce qu'il écrit lui-même dans un fichier surveillé est testé à sa fin.
        let start = (!place.is_in_script()).then(|| self.context.world.start_script());
        let result = run(self, shell);
        if let (Some(start), Ok(_) | Err(Stop::Exit(_))) = (start, &result) {
            self.check_written_files(&start)?;
        }
        // Arrêté par ce que ce moteur ne sait pas faire, le script n'est pas fini : la référence, elle, continue.
        if !matches!(result, Err(Stop::Unported(_))) {
            self.context
                .events
                .emit(GameEvent::ScriptEnded { host, path, user });
        }
        result
    }

    fn check_written_files(&mut self, start: &ScriptStart) -> Result<(), Stop> {
        let context = &mut self.context;
        let work = &mut *context.work;
        let mut charge = |characters| work.charge_text(characters);
        let matched = context
            .world
            .check_script(start, context.budget, &mut charge)?;
        for event in matched {
            context.events.emit(event);
        }
        Ok(())
    }

    /// Exécute un script ligne par ligne, comme bash : une erreur de syntaxe ou un mot impossible à développer ne
    /// l'arrête qu'à sa ligne.
    fn run_text(
        &mut self,
        script: ScriptText<'_>,
        shell: &mut ShellState,
        launch: Launch<'_>,
    ) -> Result<u8, Stop> {
        let frame = ScriptFrame::new(script.name);
        let place = launch.place.in_script(
            script.parameters,
            &frame,
            script.is_in_subshell,
            launch.is_stdin_terminal,
        )?;
        let stderr = &launch.redirected.stderr;
        let mut streams = Streams {
            stdin: launch.stdin,
            stdout: launch.redirected.stdout.clone(),
            stderr: stderr.clone(),
        };
        let mut status = 0;
        let mut reader = ScriptReader::new(script.text);
        loop {
            let line = reader.next();
            self.expansion_work.reading.add(reader.take_work())?;
            let Some(line) = line else {
                return Ok(status);
            };
            let line = match line {
                Ok(line) => line,
                Err(error) => {
                    let message = syntax_message(&error, script.syntax_name);
                    self.report_as_is(&message, stderr);
                    return Ok(STOPPED);
                }
            };
            status = match self.run_list(shell, &line, streams.clone(), place) {
                Err(Stop::Expansion { message, status }) => {
                    self.report(&message, stderr, place);
                    return Ok(status);
                }
                Err(Stop::ScriptStopped(message)) => {
                    self.report_as_is(&message, stderr);
                    return Ok(STOPPED);
                }
                other => other?,
            };
            streams = streams.after_reading();
            self.check_progress()?;
        }
    }

    /// Refus du nouveau bash lui-même, et non du script qui le lance. `source` : ce qu'il devait lire.
    fn refuse_text(&mut self, source: &str, error: Unreadable, launch: Launch<'_>) -> u8 {
        let message = format!("{source}: {error}");
        self.report_as_is(&message, &launch.redirected.stderr);
        error.status()
    }

    /// Affiche pourquoi un script n'est pas lancé, et rend son code.
    fn refuse(&mut self, message: &str, status: u8, launch: Launch<'_>) -> u8 {
        self.report(message, &launch.redirected.stderr, launch.place);
        status
    }
}

/// Arrêt du script en cours, si ces mots nomment une commande qui en changerait le déroulement.
pub(super) fn check_stopper(words: &[String], place: Place<'_>) -> Result<(), Stop> {
    let stopper = match words {
        _ if !place.is_in_script() => return Ok(()),
        [name, first, ..] if name == "set" => format!("set {first}"),
        [name, ..] if STOPPERS.contains(&name.as_str()) => name.clone(),
        _ => return Ok(()),
    };
    let message =
        format!("(CyberLab) « {stopper} » n'est pas simulé dans un script : le script s'arrête.");
    Err(Stop::ScriptStopped(
        place.situate(&message, &mut 0).into_owned(),
    ))
}

/// Erreur de syntaxe précédée du nom du script et de sa ligne, avec le texte de cette ligne si bash le montre.
fn syntax_message(error: &ScriptError, name: &str) -> String {
    let place = format!("{}: line {}: ", short_name(name), error.line);
    let message = error.error.to_string();
    let message = message.strip_prefix("bash: ").unwrap_or(&message);
    match &error.near {
        Some(line) => format!("{place}{message}\n{place}`{line}'"),
        None => format!("{place}{message}"),
    }
}
