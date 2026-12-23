//! `echo` : affiche du texte.

use crate::commands::options::known_letters;
use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::shell::EscapeStyle;

static MANUAL: Manual = Manual {
    synopsis: &["echo [-neE] [texte...]"],
    description: &[
        "echo affiche ses arguments, séparés par une espace, suivis d'un retour à la ligne. On s'en sert pour afficher une variable ($HOME), écrire dans un fichier (avec >) ou envoyer du texte à une autre commande (avec |).",
        "Mets le texte entre apostrophes '…' pour qu'aucun caractère ($, *, !) ne soit interprété par le shell.",
    ],
    options: &[
        ("-n", "n'ajoute pas de retour à la ligne final."),
        (
            "-e",
            "interprète les séquences \\n (retour à la ligne), \\t (tabulation), \\\\ (barre oblique)…",
        ),
        ("-E", "n'interprète pas ces séquences (par défaut)."),
    ],
    examples: &[
        ("echo Salut le monde", "affiche Salut le monde."),
        ("echo $HOME", "affiche le chemin de ton dossier personnel."),
        (
            "echo -n bonjour | base64",
            "encode le mot sans le retour à la ligne.",
        ),
        (
            "echo 'nouvelle ligne' >> notes.txt",
            "ajoute une ligne à la fin d'un fichier.",
        ),
    ],
    not_simulated: None,
    see_also: &["printf", "cat"],
};

pub(in crate::commands) struct Echo;

impl Command for Echo {
    fn name(&self) -> &'static str {
        "echo"
    }

    fn summary(&self) -> &'static str {
        "Affiche du texte."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    /// Son premier argument est une donnée, jamais une option.
    fn has_help_option(&self) -> bool {
        false
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let mut words = context.arguments();
        let mut ends_line = true;
        let mut decodes = false;
        while let [option, rest @ ..] = words {
            let read = known_letters(option, is_option);
            context.charge_uncounted(cost::read(read) / 2)?;
            if read == 0 || read + 1 < option.len() {
                break;
            }
            ends_line &= !option.contains('n');
            // La dernière de `-e` et `-E` l'emporte.
            let last = option.bytes().rfind(|letter| matches!(letter, b'e' | b'E'));
            decodes = last.map_or(decodes, |last| last == b'e');
            words = rest;
        }
        let mut text = words.join(" ");
        if decodes {
            let decoded = EscapeStyle::Echo.decode(&text);
            context.charge_uncounted(decoded.work)?;
            text = decoded.text;
            ends_line &= !decoded.stops_output;
        }
        if ends_line {
            text.push('\n');
        }
        Ok(CommandResult::success(text))
    }
}

/// Un mot fait d'autres lettres commence le texte.
fn is_option(letter: u8) -> bool {
    matches!(letter, b'n' | b'e' | b'E')
}
