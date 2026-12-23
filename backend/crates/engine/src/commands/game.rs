//! Commandes du jeu : proposer un flag, demander un indice.

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::text::{is_blank, trim};

static SUBMIT_MANUAL: Manual = Manual {
    synopsis: &["submit flag"],
    description: &[
        "submit valide la mission avec le flag que tu as trouvé. Un flag ressemble à CYBERLAB{...} : copie-le en entier, accolades comprises. Un flag incorrect est refusé : vérifie ce que tu as copié et recommence.",
    ],
    options: &[],
    examples: &[("submit CYBERLAB{exemple}", "soumet ce flag.")],
    not_simulated: None,
    see_also: &["hint"],
};

static HINT_MANUAL: Manual = Manual {
    synopsis: &["hint"],
    description: &[
        "hint donne un indice sur l'objectif en cours quand tu es bloqué. Chaque appel donne un indice plus précis, sur trois niveaux. Chaque indice utilisé réduit un peu l'expérience gagnée pour la mission.",
    ],
    options: &[],
    examples: &[("hint", "un indice pour l'objectif en cours.")],
    not_simulated: None,
    see_also: &["submit", "help"],
};

/// `submit` : propose un flag.
pub(super) struct Submit;

impl Command for Submit {
    fn name(&self) -> &'static str {
        "submit"
    }

    fn summary(&self) -> &'static str {
        "Soumet le flag trouvé pour valider la mission."
    }

    fn manual(&self) -> &Manual {
        &SUBMIT_MANUAL
    }

    /// Un essai de flag et un indice sont toujours notés, même dans un journal plein.
    fn runs_with_full_log(&self) -> bool {
        true
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let flag = context.arguments().join(" ");
        // Seuls les blancs qui l'entourent sont lus.
        let blanks = flag.len() - trim(&flag).len();
        context.charge_uncounted(cost::read(blanks))?;
        Ok(if is_blank(&flag) {
            CommandResult::failure("usage: submit <flag>", 1)
        } else if context.submit_flag(&flag) {
            CommandResult::success("[+] Flag valide ! Mission accomplie.")
        } else {
            CommandResult::failure("[-] Flag incorrect. Vérifie ce que tu as copié.", 1)
        })
    }
}

/// `hint` : donne l'indice suivant.
pub(super) struct HintCommand;

impl Command for HintCommand {
    fn name(&self) -> &'static str {
        "hint"
    }

    fn summary(&self) -> &'static str {
        "Donne un indice sur l'objectif en cours."
    }

    fn manual(&self) -> &Manual {
        &HINT_MANUAL
    }

    /// Un essai de flag et un indice sont toujours notés, même dans un journal plein.
    fn runs_with_full_log(&self) -> bool {
        true
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::success(match context.request_hint() {
            Some(hint) => format!(
                "[Indice {}/3 – {}] {}",
                hint.level(),
                hint.objective_label(),
                hint.text()
            ),
            None => "Tous les objectifs sont remplis, plus d'indice nécessaire.".to_owned(),
        }))
    }
}
