//! `exit` : ferme le shell courant et revient à celui d'avant.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;
use crate::text::is_number;

#[cfg(test)]
mod tests;

static MANUAL: Manual = Manual {
    synopsis: &["exit [code]"],
    description: &[
        "exit quitte le shell courant. Après une connexion ssh, il ferme la session sur la machine distante et te ramène sur la machine d'où tu t'étais connecté (l'invite change). Après su ou sudo -i, il te rend ton identité d'avant.",
        "Sur ta propre machine (kali), exit ne ferme rien dans CyberLab. Le code donné devient le code de retour du shell ; sans code, c'est celui de la dernière commande.",
    ],
    options: &[],
    examples: &[
        ("exit", "ferme la session ssh ou su en cours."),
        ("exit 1", "quitte avec le code de retour 1."),
    ],
    not_simulated: None,
    see_also: &["ssh", "su", "sudo"],
};

/// Chiffres d'un code, au plus : au-delà, bash le refuse aussi.
const MAX_DIGITS: usize = 18;

pub(super) struct Exit;

impl Command for Exit {
    fn name(&self) -> &'static str {
        "exit"
    }

    fn summary(&self) -> &'static str {
        "Ferme le shell courant (session ssh, su) et revient au précédent."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        context.charge_arguments()?;
        let (error, status) = match context.arguments() {
            [] => (String::new(), context.last_status()),
            [code] => match parse_status(code) {
                Some(status) => (String::new(), status),
                // Le shell se ferme quand même.
                None => (format!("bash: exit: {code}: numeric argument required"), 2),
            },
            _ => {
                let message = "bash: exit: too many arguments";
                return Ok(CommandResult::failure(message, 1));
            }
        };
        let message = if context.is_in_subshell() {
            ""
        } else if !context.close_shell() {
            "(CyberLab) Tu es déjà sur ta machine.\n"
        } else if context.is_login_shell() {
            "logout\n"
        } else {
            "exit\n"
        };
        Ok(CommandResult::new(message, error, status).ending_shell())
    }
}

/// Code ramené entre 0 et 255, comme dans le moteur TypeScript : un nombre à virgule, arrondi au-delà de 2^53.
fn parse_status(code: &str) -> Option<u8> {
    let digits = code.strip_prefix(['+', '-']).unwrap_or(code);
    if !is_number(digits) || digits.len() > MAX_DIGITS {
        return None;
    }
    let number: f64 = code.parse().ok()?;
    Some(number.rem_euclid(256.0) as u8)
}
