use std::borrow::Cow;

use serde::Serialize;

use crate::commands::CommandResult;
use crate::limits::{MAX_OUTPUT_LENGTH, cost};
use crate::text::cut;

const TRUNCATED: &str = "\n(CyberLab) sortie tronquée à 1 Mio\n";

/// Résultat d'une ligne tapée au terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ExecOutput {
    stdout: String,
    stderr: String,
    exit_code: u8,
    /// L'écran est effacé avant d'afficher la sortie.
    clear: bool,
    /// La saisie suivante est un mot de passe.
    #[serde(skip_serializing_if = "Option::is_none")]
    masked: Option<bool>,
    /// La même sortie, dans l'ordre d'affichage ; absente si aucune commande n'a été lancée.
    #[serde(skip_serializing_if = "Option::is_none")]
    chunks: Option<Vec<OutputChunk>>,
}

/// Morceau de sortie.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct OutputChunk {
    stream: Stream,
    text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum Stream {
    Stdout,
    Stderr,
}

impl ExecOutput {
    /// Aucune sortie, sans erreur : ligne blanche.
    pub(crate) fn empty() -> Self {
        Self::refusal(String::new(), 0)
    }

    /// Ligne qui n'a pas été exécutée.
    pub(super) fn refusal(message: String, exit_code: u8) -> Self {
        Self {
            stdout: String::new(),
            stderr: message,
            exit_code,
            clear: false,
            masked: None,
            chunks: None,
        }
    }

    /// Code d'un programme arrêté par Ctrl+C.
    pub const INTERRUPTED: u8 = 130;

    /// Ligne annulée avant sa fin, et tout ce qu'elle avait affiché avec elle.
    pub(crate) fn cancelled(message: String) -> Self {
        Self::refusal(message, 1)
    }

    /// Réponse d'un programme à une ligne : elle est montrée d'un bloc.
    pub(super) fn of_program(result: &CommandResult) -> Self {
        Self {
            stdout: truncated(result.stdout()).into_owned(),
            clear: result.clears_screen(),
            ..Self::refusal(result.stderr().to_owned(), result.exit_code())
        }
    }

    /// Programme interrompu par Ctrl+C.
    pub(crate) fn interrupted() -> Self {
        Self::refusal(String::new(), Self::INTERRUPTED)
    }

    /// Ajoute, en un morceau à part, ce que le terminal affiche quand le shell du programme est tué.
    pub(super) fn followed_by_error(self, message: String, exit_code: u8) -> Self {
        let chunk = |stream, text: &str| {
            let text = text.to_owned();
            (!text.is_empty()).then_some(OutputChunk { stream, text })
        };
        let chunks = [
            chunk(Stream::Stdout, &self.stdout),
            chunk(Stream::Stderr, &self.stderr),
            chunk(Stream::Stderr, &message),
        ];
        let separator = if self.stderr.is_empty() { "" } else { "\n" };
        Self {
            stderr: format!("{}{separator}{message}", self.stderr),
            exit_code,
            chunks: Some(chunks.into_iter().flatten().collect()),
            ..self
        }
    }

    /// Prévient le terminal que la saisie suivante est masquée, ou non.
    pub(crate) fn before_masked_input(self, is_masked: bool) -> Self {
        Self {
            masked: is_masked.then_some(true),
            ..self
        }
    }

    pub fn stdout(&self) -> &str {
        &self.stdout
    }

    /// Messages d'erreur, séparés par des retours à la ligne.
    pub fn stderr(&self) -> &str {
        &self.stderr
    }

    pub fn exit_code(&self) -> u8 {
        self.exit_code
    }

    /// La saisie suivante est un mot de passe : ni affichée, ni gardée.
    pub fn is_masked(&self) -> bool {
        self.masked == Some(true)
    }

    /// L'écran a été effacé avant cette sortie.
    pub(crate) fn clears_screen(&self) -> bool {
        self.clear
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.stdout.is_empty() && self.stderr.is_empty()
    }

    /// Montre d'abord la ligne rappelée de l'historique, sur la sortie d'erreur comme bash. Un écran effacé l'emporte.
    pub(super) fn after_recalled_line(self, line: &str) -> Self {
        if self.clear {
            return self;
        }
        let chunk = |stream, text| OutputChunk { stream, text };
        let mut chunks = self.chunks.unwrap_or_else(|| {
            // Sans aucune commande lancée, il n'y a que le message d'erreur.
            let message = Some(self.stderr.clone()).filter(|message| !message.is_empty());
            let message = message.map(|message| chunk(Stream::Stderr, message));
            message.into_iter().collect()
        });
        match chunks.first_mut() {
            Some(first) if first.stream == Stream::Stderr => {
                first.text = format!("{line}\n{}", first.text);
            }
            _ => chunks.insert(0, chunk(Stream::Stderr, line.to_owned())),
        }
        let separator = if self.stderr.is_empty() { "" } else { "\n" };
        Self {
            stderr: format!("{line}{separator}{}", self.stderr),
            chunks: Some(chunks),
            ..self
        }
    }
}

/// Écran pendant une ligne : ce qui s'affiche, dans l'ordre.
#[derive(Debug, Default)]
pub(super) struct Screen {
    chunks: Vec<OutputChunk>,
    output: StreamLength,
    errors: StreamLength,
    is_cleared: bool,
}

/// Longueur déjà affichée d'un flux.
#[derive(Debug, Default)]
struct StreamLength {
    characters: u64,
    /// La suite n'est plus affichée.
    is_full: bool,
}

impl Screen {
    pub(super) fn print(&mut self, text: &str) {
        self.add(Stream::Stdout, text);
    }

    /// Affiche un message d'erreur. Deux messages de suite sont séparés par un retour à la ligne : celui qui termine le
    /// texte est retiré.
    pub(super) fn print_error(&mut self, message: &str) {
        self.add(
            Stream::Stderr,
            message.strip_suffix('\n').unwrap_or(message),
        );
    }

    /// La suite de ce flux n'est plus affichée.
    pub(super) fn is_full(&self, stream: Stream) -> bool {
        match stream {
            Stream::Stdout => self.output.is_full,
            Stream::Stderr => self.errors.is_full,
        }
    }

    /// `clear` : ce qui précède disparaît.
    pub(super) fn clear(&mut self) {
        *self = Self {
            is_cleared: true,
            ..Self::default()
        };
    }

    pub(super) fn into_output(self, exit_code: u8) -> ExecOutput {
        let texts = |stream| -> Vec<&str> {
            let of_stream = self.chunks.iter().filter(|chunk| chunk.stream == stream);
            of_stream.map(|chunk| chunk.text.as_str()).collect()
        };
        ExecOutput {
            stdout: texts(Stream::Stdout).concat(),
            stderr: texts(Stream::Stderr).join("\n"),
            exit_code,
            clear: self.is_cleared,
            masked: None,
            chunks: Some(self.chunks),
        }
    }

    fn add(&mut self, stream: Stream, text: &str) {
        let (length, notice) = match stream {
            Stream::Stdout => (&mut self.output, TRUNCATED),
            Stream::Stderr => (&mut self.errors, TRUNCATED.trim_end()),
        };
        if text.is_empty() || length.is_full {
            return;
        }
        let room = MAX_OUTPUT_LENGTH - length.characters;
        let (kept, notice) = match cut(text, room) {
            Some(kept) => {
                length.is_full = true;
                (kept, notice)
            }
            None => {
                length.characters += text.chars().count() as u64;
                (text, "")
            }
        };
        match self.chunks.last_mut() {
            Some(last) if last.stream == stream => {
                if stream == Stream::Stderr {
                    last.text.push('\n');
                }
                last.text.extend([kept, notice]);
            }
            _ => self.chunks.push(OutputChunk {
                stream,
                text: format!("{kept}{notice}"),
            }),
        }
    }
}

/// Travail de couper `text`, en caractères : il n'est parcouru que s'il a plus d'octets que la limite.
pub(super) fn cost_of_truncation(text: &str) -> u64 {
    if text.len() as u64 > MAX_OUTPUT_LENGTH {
        cost::measured(text.len())
    } else {
        0
    }
}

/// Comme [`truncated`], sans recopier un texte assez court.
pub(super) fn truncate(text: String) -> String {
    if let Cow::Owned(cut) = truncated(&text) {
        return cut;
    }
    text
}

/// Sortie d'une commande, coupée au-delà de la limite avec un avertissement.
pub(super) fn truncated(text: &str) -> Cow<'_, str> {
    match cut(text, MAX_OUTPUT_LENGTH) {
        Some(kept) => format!("{kept}{TRUNCATED}").into(),
        None => text.into(),
    }
}
