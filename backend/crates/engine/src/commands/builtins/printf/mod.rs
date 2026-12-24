//! `printf` : texte mis en forme selon un modèle.

mod arguments;
mod decimal;
mod directive;
mod numbers;
mod writer;

use writer::Writer;

use crate::commands::{Command, CommandContext, CommandResult, Manual};
use crate::limits::Interruption;

static MANUAL: Manual = Manual {
    synopsis: &["printf format [argument...]"],
    description: &[
        "printf affiche du texte selon un modèle. Chaque % du format est remplacé par l'argument suivant ; le format est réutilisé tant qu'il reste des arguments. Il n'ajoute pas de retour à la ligne : écris \\n dans le format.",
        "Conversions : %s texte, %d entier, %x et %X hexadécimal, %o octal, %c caractère, %f nombre à virgule, %b texte avec séquences \\n, %% un signe %. Largeur et précision : %5s (aligné à droite), %-5s (à gauche), %03d (zéros devant), %.2f (deux décimales).",
    ],
    options: &[],
    examples: &[
        ("printf '%s-%d\\n' port 80", "affiche port-80."),
        ("printf '%s\\n' a b c", "une ligne par argument."),
        ("printf '%x\\n' 255", "255 en hexadécimal : ff."),
        (
            "printf '%-10s %5s\\n' service port",
            "des colonnes alignées.",
        ),
    ],
    not_simulated: Some("-v variable (résultat dans une variable), %q, %(…)T."),
    see_also: &["echo", "awk"],
};

pub(in crate::commands) struct Printf;

impl Command for Printf {
    fn name(&self) -> &'static str {
        "printf"
    }

    fn summary(&self) -> &'static str {
        "Affiche du texte mis en forme (%s, %d, %x…)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let arguments = match context.arguments() {
            [first, rest @ ..] if first == "--" => rest,
            arguments => arguments,
        };
        let Some((format, values)) = arguments.split_first() else {
            let usage = "printf: usage: printf [-v var] format [arguments]";
            return Ok(CommandResult::failure(usage, 2));
        };
        if format.len() > 1 && format.starts_with('-') {
            return Ok(CommandResult::unsupported_option("printf", format));
        }
        let mut writer = Writer::new(values);
        // Le modèle sert tant qu'il reste des arguments, s'il en consomme.
        loop {
            context.check_budget()?;
            let before = writer.used();
            writer.write_format(format);
            context.charge_uncounted(writer.take_work())?;
            if writer.has_stopped() || writer.used() == before || writer.used() >= values.len() {
                break;
            }
        }
        Ok(writer.into_result())
    }
}
