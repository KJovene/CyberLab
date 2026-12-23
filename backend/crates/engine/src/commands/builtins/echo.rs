//! `echo` : affiche du texte.

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;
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
        while let [option, rest @ ..] = words
            && let Some(letters) = option_letters(option)
        {
            for letter in letters.chars() {
                match letter {
                    'n' => ends_line = false,
                    _ => decodes = letter == 'e',
                }
            }
            words = rest;
        }
        let mut text = words.join(" ");
        if decodes {
            context.charge_uncounted(EscapeStyle::cost_of_decoding(&text))?;
            let decoded = EscapeStyle::Echo.decode(&text);
            text = decoded.text;
            ends_line &= !decoded.stops_output;
        }
        if ends_line {
            text.push('\n');
        }
        Ok(CommandResult::success(text))
    }
}

/// Lettres d'une option ; tout autre mot commence le texte.
fn option_letters(word: &str) -> Option<&str> {
    let letters = word.strip_prefix('-')?;
    let is_option = !letters.is_empty() && letters.chars().all(|c| "neE".contains(c));
    is_option.then_some(letters)
}
