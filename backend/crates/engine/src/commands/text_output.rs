use super::context::CHARACTERS_PER_UNIT;
use super::{CommandContext, CommandResult};
use crate::limits::MAX_OUTPUT_LENGTH;
use crate::text::cut;

/// Sortie d'une commande qui transforme du texte. Chaque ajout dépense le travail de la ligne, et rien n'est gardé
/// au-delà de ce que le shell affiche : une commande s'arrête dès que `add` rend faux.
pub(super) struct TextOutput {
    command: &'static str,
    text: String,
    characters: u64,
    /// Unités de travail déjà dépensées pour ce texte.
    spent: u64,
    is_exhausted: bool,
}

impl TextOutput {
    pub(super) fn new(command: &'static str) -> Self {
        Self {
            command,
            text: String::new(),
            characters: 0,
            spent: 0,
            is_exhausted: false,
        }
    }

    /// Ajoute du texte ; faux quand la commande doit s'arrêter.
    pub(super) fn add(&mut self, text: &str, context: &mut CommandContext<'_>) -> bool {
        if self.is_full() || self.is_exhausted {
            return false;
        }
        // Un caractère de trop suffit : le shell coupera, avec son avertissement.
        let text = cut(text, MAX_OUTPUT_LENGTH + 1 - self.characters).unwrap_or(text);
        self.text.push_str(text);
        self.characters += text.chars().count() as u64;
        let units = self.characters / CHARACTERS_PER_UNIT;
        if units > self.spent {
            self.is_exhausted = !context.spend_work(units - self.spent);
            self.spent = units;
        }
        !self.is_full() && !self.is_exhausted
    }

    /// Longueur du texte, en caractères.
    pub(super) fn length(&self) -> u64 {
        self.characters
    }

    /// Le travail de la ligne est épuisé.
    pub(super) fn is_exhausted(&self) -> bool {
        self.is_exhausted
    }

    /// Résultat de la commande, avec ses messages d'erreur ; l'épuisement du travail en ajoute un et donne le code 1.
    pub(super) fn into_result(self, mut errors: Vec<String>, exit_code: u8) -> CommandResult {
        let exit_code = if self.is_exhausted {
            errors.push(work_notice(self.command));
            1
        } else {
            exit_code
        };
        CommandResult::new(self.text, errors.join("\n"), exit_code)
    }

    fn is_full(&self) -> bool {
        self.characters > MAX_OUTPUT_LENGTH
    }
}

/// Message d'une commande de texte arrêtée faute de travail.
pub(super) fn work_notice(command: &str) -> String {
    format!(
        "{command}: (CyberLab) arrêt : trop de texte traité sur cette ligne (boucle ou tube trop gros)."
    )
}
