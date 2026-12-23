//! `history` : lignes déjà tapées.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::text::is_number;

static MANUAL: Manual = Manual {
    synopsis: &["history [n]"],
    description: &[
        "history affiche la liste numérotée des commandes tapées pendant cette session ; avec un nombre n, seulement les n dernières. La flèche du haut du clavier rappelle aussi les commandes précédentes.",
        "Le shell sait les relancer : !! répète la dernière commande (sudo !! la relance avec sudo), !n la commande numéro n, !-2 l'avant-dernière, !texte la plus récente qui commence par texte, et !$ reprend le dernier mot de la commande précédente.",
    ],
    options: &[],
    examples: &[
        ("history", "toutes tes commandes de la session."),
        ("history 5", "les cinq dernières."),
        ("history | grep nmap", "retrouve tes anciens scans."),
    ],
    not_simulated: Some("les options (-c, -d, -w, -r…), !?texte? et les modificateurs (:s, :p…)."),
    see_also: &["clear"],
};

pub(in crate::commands) struct HistoryCommand;

impl Command for HistoryCommand {
    fn name(&self) -> &'static str {
        "history"
    }

    fn summary(&self) -> &'static str {
        "Affiche les commandes déjà tapées."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let arguments = match context.arguments() {
            [first, rest @ ..] if first == "--" => rest,
            [first, ..] if first.starts_with('-') && first.len() > 1 => {
                return Ok(CommandResult::unsupported_option("history", first));
            }
            arguments => arguments,
        };
        let numbers = arguments.iter().map(|argument| cost::number(argument));
        context.charge_uncounted(numbers.sum())?;
        let lines = context.history();
        let shown = match arguments {
            [] => lines.len(),
            // Un nombre démesuré les montre toutes.
            [count] if is_number(count) => count.parse().unwrap_or(usize::MAX),
            [other] => {
                let message = format!("bash: history: {other}: numeric argument required");
                return Ok(CommandResult::failure(message, 1));
            }
            _ => {
                return Ok(CommandResult::failure(
                    "bash: history: too many arguments",
                    1,
                ));
            }
        };
        let numbered = (1_u64..).zip(lines).skip(lines.len().saturating_sub(shown));
        let numbered = numbered.map(|(number, line)| format!("{number:>5}  {line}\n"));
        Ok(CommandResult::success(numbered.collect::<String>()))
    }
}
