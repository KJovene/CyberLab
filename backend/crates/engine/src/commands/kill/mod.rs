//! `kill` : envoie un signal à des processus de la machine.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::events::GameEvent;
use crate::limits::{Interruption, cost};
use crate::text::{is_number, parse_digits, without_leading_zeros};
use crate::world::{Pid, Process, Reaction, Signal, SignalEffect, SignalOutcome};

#[cfg(test)]
mod tests;

static MANUAL: Manual = Manual {
    synopsis: &["kill [-signal] pid...", "kill -s signal pid...", "kill -l"],
    description: &[
        "kill envoie un signal à un processus, désigné par son numéro (PID, donné par ps). Par défaut, c'est SIGTERM (15), une demande polie d'arrêt ; SIGKILL (-9) arrête de force. Tu ne peux viser que tes propres processus ; root peut viser tous ceux de la machine.",
        "Un shell ignore SIGTERM : kill $$ ne le ferme pas, kill -9 $$ ferme la session ssh ou su (comme exit). Tuer le sshd de ta session ferme la connexion. Un processus relancé par cron revient tant que sa ligne est dans la crontab.",
    ],
    options: &[
        ("-9", "SIGKILL : arrêt forcé (aussi -KILL, -s KILL)."),
        (
            "-15",
            "SIGTERM : demande d'arrêt, par défaut (aussi -TERM).",
        ),
        ("-s nom", "le signal à envoyer, par son nom."),
        ("-l", "liste des signaux."),
    ],
    examples: &[
        ("kill 4242", "demande au processus 4242 de s'arrêter."),
        ("kill -9 4242", "l'arrête de force."),
        ("kill -l", "la liste des signaux."),
    ],
    not_simulated: Some("les groupes de processus (kill 0, kill -- -PID) et les tâches (%1)."),
    see_also: &["ps", "pkill", "pgrep"],
};

const USAGE: &str =
    "kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]";
const MAX_TARGETS: usize = 64;
/// Signaux par ligne de `kill -l`.
const TABLE_COLUMNS: usize = 5;

/// Travail compté pour chaque signal que `kill -l` traduit, en caractères : son nom est comparé à tous les autres.
const SIGNAL_COST: u64 = 256;
/// Le même, pour un numéro ou un texte qui n'est comparé à aucun nom.
const NUMBER_COST: u64 = 5;

pub(super) struct Kill;

impl Command for Kill {
    fn name(&self) -> &'static str {
        "kill"
    }

    fn summary(&self) -> &'static str {
        "Envoie un signal à un processus (par défaut : demande d'arrêt, TERM)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        context.charge_arguments()?;
        match context.arguments() {
            [option] if is_list(option) => Ok(CommandResult::success(signal_table())),
            [option, signals @ ..] if is_list(option) => translate(signals, context),
            arguments => match read_arguments(arguments) {
                Ok((signal, targets)) => signal_all(signal, targets, context),
                Err(refusal) => Ok(refusal),
            },
        }
    }
}

fn is_list(option: &str) -> bool {
    matches!(option, "-l" | "-L")
}

fn invalid_signal(written: &str) -> String {
    format!("bash: kill: {written}: invalid signal specification")
}

/// Tous les signaux, avec leur numéro.
fn signal_table() -> String {
    let signals: Vec<String> = Signal::all()
        .map(|signal| format!("{:>2}) SIG{}", signal.number(), signal.name()))
        .collect();
    let lines = signals.chunks(TABLE_COLUMNS).map(|line| {
        // Bash laisse une tabulation à la fin d'une ligne incomplète.
        let end = if line.len() == TABLE_COLUMNS {
            "\n"
        } else {
            "\t\n"
        };
        line.join("\t") + end
    });
    lines.collect()
}

/// `kill -l 9 TERM` : le nom d'un numéro, ou d'un code de sortie, et le numéro d'un nom.
fn translate(
    signals: &[String],
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    let mut text = String::new();
    for written in signals {
        let is_number = is_number(written);
        // Un texte trop long pour être un nom n'est comparé à aucun.
        let is_compared = !is_number && Signal::can_be_name(written);
        let search = if is_compared {
            SIGNAL_COST
        } else {
            NUMBER_COST
        };
        context.charge_uncounted(search + cost::digits(written))?;
        let signal = if is_number {
            let number = parse_digits::<u8>(written);
            let number = number.map(|n| if n > 128 { n - 128 } else { n });
            number.and_then(Signal::from_number)
        } else {
            Signal::parse(written)
        };
        let Some(signal) = signal.filter(|signal| *signal != Signal::PROBE) else {
            return Ok(CommandResult::new(text, invalid_signal(written), 1));
        };
        if is_number {
            text.push_str(&signal.name());
        } else {
            text.push_str(&signal.number().to_string());
        }
        text.push('\n');
    }
    Ok(CommandResult::success(text))
}

/// Signal à envoyer, `TERM` par défaut, et processus visés.
fn read_arguments(arguments: &[String]) -> Result<(Signal, &[String]), CommandResult> {
    let invalid = |written: &str| CommandResult::failure(invalid_signal(written), 1);
    let (signal, rest) = match arguments {
        [option] if option == "-s" || option == "-n" => {
            let message = format!("bash: kill: {option}: option requires an argument\n{USAGE}");
            return Err(CommandResult::failure(message, 2));
        }
        [option, written, rest @ ..] if option == "-s" || option == "-n" => {
            let signal = Signal::parse(written).filter(|_| option == "-s" || is_number(written));
            (signal.ok_or_else(|| invalid(written))?, rest)
        }
        [option, rest @ ..] if option.starts_with('-') && option != "-" && option != "--" => {
            let written = &option[1..];
            (
                Signal::parse(written).ok_or_else(|| invalid(written))?,
                rest,
            )
        }
        _ => (Signal::TERM, arguments),
    };
    let targets = match rest {
        [first, targets @ ..] if first == "--" => targets,
        targets => targets,
    };
    if targets.is_empty() {
        return Err(CommandResult::failure(USAGE, 2));
    }
    if targets.len() > MAX_TARGETS {
        return Err(CommandResult::too_many_arguments("kill"));
    }
    Ok((signal, targets))
}

fn signal_all(
    signal: Signal,
    targets: &[String],
    context: &mut CommandContext<'_>,
) -> Result<CommandResult, Interruption> {
    let is_program = context.is_run_by_program();
    let mut errors = Vec::new();
    for target in targets {
        context.check_budget()?;
        let digits = target.strip_prefix('-').unwrap_or(target);
        context.charge_uncounted(cost::digits(digits))?;
        match read_target(target, is_program) {
            Err(error) => errors.push(error),
            Ok(number) => match deliver(signal, number, context) {
                Delivery::Sent => {}
                Delivery::Refused(reason) => errors.push(refusal(number, &reason, is_program)),
                // Le shell qui lance la commande n'est plus là : les cibles suivantes sont oubliées.
                Delivery::ShellClosed => {
                    return Ok(CommandResult::failure(
                        errors.join("\n"),
                        signal.death_status(),
                    ));
                }
            },
        }
    }
    Ok(CommandResult::from_errors(&errors))
}

/// Numéro de processus écrit par le joueur, sans ses zéros de tête, ou le message de refus.
fn read_target(target: &str, is_program: bool) -> Result<&str, String> {
    if target.starts_with('%') && !is_program {
        return Err(format!("bash: kill: {target}: no such job"));
    }
    if !is_number(target.strip_prefix('-').unwrap_or(target)) {
        return Err(if is_program {
            format!("kill: failed to parse argument: '{target}'")
        } else {
            format!("bash: kill: {target}: arguments must be process or job IDs")
        });
    }
    let number = without_leading_zeros(target);
    if number.is_empty() || number.starts_with('-') {
        let reason =
            "(CyberLab) les groupes de processus (0 ou numéro négatif) ne sont pas simulés";
        return Err(refusal(target, reason, is_program));
    }
    Ok(number)
}

/// Message de la commande interne de bash, ou du programme `/usr/bin/kill`.
fn refusal(target: &str, reason: &str, is_program: bool) -> String {
    if is_program {
        format!("kill: ({target}): {reason}")
    } else {
        format!("bash: kill: ({target}) - {reason}")
    }
}

/// Ce qu'est devenu un signal.
enum Delivery {
    Sent,
    Refused(String),
    /// Il a tué un shell ouvert par le joueur, donc ceux ouverts par-dessus.
    ShellClosed,
}

fn deliver(signal: Signal, number: &str, context: &mut CommandContext<'_>) -> Delivery {
    let refused = |reason: &str| Delivery::Refused(reason.to_owned());
    let pid = parse_digits(number).map(Pid::new);
    let process = pid.and_then(|pid| context.host().processes().get(pid));
    let Some(process) = process else {
        return refused("No such process");
    };
    if !process.can_be_signaled_by(context.credentials()) {
        return refused("Operation not permitted");
    }
    let pid = process.pid();
    if signal != Signal::PROBE
        && let Some(depth) = context.shell_depth_of(pid)
    {
        return match process.reaction_to(signal) {
            Reaction::Ignore | Reaction::Continue => Delivery::Sent,
            _ if depth == 0 => {
                let name = process.short_name();
                Delivery::Refused(format!(
                    "(CyberLab) le terminal de ta machine reste ouvert : {pid} ({name}) n'a pas été arrêté."
                ))
            }
            Reaction::Stop => {
                refused("(CyberLab) suspendre un processus de ta propre session n'est pas simulé.")
            }
            Reaction::Die => {
                let event = killed_event(process, signal, context);
                context.emit(event);
                context.kill_shells_from(depth, signal);
                Delivery::ShellClosed
            }
        };
    }
    let (who, now_ms) = (context.credentials().clone(), context.now_ms());
    let outcome = context
        .processes_mut()
        .send_signal(pid, signal, &who, now_ms);
    match outcome {
        SignalOutcome::NoSuchProcess => refused("No such process"),
        SignalOutcome::NotPermitted => refused("Operation not permitted"),
        SignalOutcome::Sent(effect) => {
            if let SignalEffect::Killed(death) = effect {
                for event in death.events(context.host().ip()) {
                    context.emit(event);
                }
            }
            Delivery::Sent
        }
    }
}

fn killed_event(process: &Process, signal: Signal, context: &CommandContext<'_>) -> GameEvent {
    GameEvent::ProcessKilled {
        host: context.host().ip().to_owned(),
        pid: process.pid().get(),
        command: process.command().to_owned(),
        signal: signal.name(),
    }
}
