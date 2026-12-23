//! `true`, `false` et `:` : ne font rien, et rendent un code.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

static TRUE_MANUAL: Manual = Manual {
    synopsis: &["true"],
    description: &[
        "true ne fait rien, avec succès (code de sortie 0). Utile pour comprendre && (lance la suite si la commande réussit) et || (lance la suite si elle échoue).",
    ],
    options: &[],
    examples: &[
        ("true && echo oui", "affiche oui."),
        ("true || echo non", "n'affiche rien."),
    ],
    not_simulated: None,
    see_also: &["false", "test"],
};

static FALSE_MANUAL: Manual = Manual {
    synopsis: &["false"],
    description: &[
        "false ne fait rien, en échouant (code de sortie 1). Utile pour comprendre && et ||.",
    ],
    options: &[],
    examples: &[
        ("false && echo oui", "n'affiche rien."),
        ("false || echo non", "affiche non."),
    ],
    not_simulated: None,
    see_also: &["true", "test"],
};

static COLON_MANUAL: Manual = Manual {
    synopsis: &[": [argument...]"],
    description: &[
        ": ne fait rien et réussit, comme true ; ses arguments sont développés puis ignorés.",
    ],
    options: &[],
    examples: &[
        ("for i in 1 2 3; do :; done", "une boucle qui ne fait rien."),
        (": > vide.txt", "crée (ou vide) un fichier."),
    ],
    not_simulated: None,
    see_also: &["true"],
};

pub(in crate::commands) struct True;

impl Command for True {
    fn name(&self) -> &'static str {
        "true"
    }

    fn summary(&self) -> &'static str {
        "Ne fait rien et réussit (code de sortie 0)."
    }

    fn manual(&self) -> &Manual {
        &TRUE_MANUAL
    }

    /// Son premier argument est une donnée, jamais une option.
    fn has_help_option(&self) -> bool {
        false
    }

    fn cost_of_reading(&self, _bytes: usize) -> u64 {
        0
    }

    fn run(&self, _context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::success(""))
    }
}

pub(in crate::commands) struct False;

impl Command for False {
    fn name(&self) -> &'static str {
        "false"
    }

    fn summary(&self) -> &'static str {
        "Ne fait rien et échoue (code de sortie 1)."
    }

    fn manual(&self) -> &Manual {
        &FALSE_MANUAL
    }

    /// Son premier argument est une donnée, jamais une option.
    fn has_help_option(&self) -> bool {
        false
    }

    fn cost_of_reading(&self, _bytes: usize) -> u64 {
        0
    }

    fn run(&self, _context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::failure("", 1))
    }
}

pub(in crate::commands) struct Colon;

impl Command for Colon {
    fn name(&self) -> &'static str {
        ":"
    }

    fn summary(&self) -> &'static str {
        "Ne fait rien et réussit (comme true)."
    }

    fn manual(&self) -> &Manual {
        &COLON_MANUAL
    }

    /// Son premier argument est une donnée, jamais une option.
    fn has_help_option(&self) -> bool {
        false
    }

    fn cost_of_reading(&self, _bytes: usize) -> u64 {
        0
    }

    fn run(&self, _context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        Ok(CommandResult::success(""))
    }
}
