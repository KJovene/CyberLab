use serde::Serialize;

/// Caractères gardés de chaque flux d'une ligne, au plus.
const MAX_LENGTH: usize = 1024 * 1024;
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
}

/// Sortie d'une ligne en cours, dans l'ordre d'affichage.
#[derive(Debug, Default)]
pub(super) struct Screen {
    chunks: Vec<OutputChunk>,
}

impl Screen {
    pub(super) fn print(&mut self, text: &str) {
        self.add(Stream::Stdout, truncated(text, TRUNCATED));
    }

    /// Affiche un message d'erreur, écrit sans retour à la ligne final.
    pub(super) fn print_error(&mut self, message: &str) {
        self.add(Stream::Stderr, truncated(message, TRUNCATED.trim_end()));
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
            clear: false,
            masked: None,
            chunks: Some(self.chunks),
        }
    }

    fn add(&mut self, stream: Stream, text: String) {
        if text.is_empty() {
            return;
        }
        match self.chunks.last_mut() {
            Some(last) if last.stream == stream => {
                if stream == Stream::Stderr {
                    last.text.push('\n');
                }
                last.text.push_str(&text);
            }
            _ => self.chunks.push(OutputChunk { stream, text }),
        }
    }
}

fn truncated(text: &str, notice: &str) -> String {
    match text.char_indices().nth(MAX_LENGTH) {
        Some((end, _)) => format!("{}{notice}", &text[..end]),
        None => text.to_owned(),
    }
}
