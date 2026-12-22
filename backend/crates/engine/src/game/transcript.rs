use serde::Serialize;

use crate::shell::ExecOutput;

/// Lignes gardées au plus ; les plus anciennes disparaissent.
const MAX_ENTRIES: usize = 2000;

/// Ce que le terminal montre de la partie : chaque ligne tapée et sa sortie.
#[derive(Debug)]
pub struct Transcript {
    entries: Vec<TranscriptEntry>,
    is_recording: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct TranscriptEntry {
    prompt: String,
    line: String,
    output: ExecOutput,
}

impl Transcript {
    /// Garde les lignes, pour les afficher.
    pub fn recording() -> Self {
        Self {
            entries: Vec::new(),
            is_recording: true,
        }
    }

    /// Ne garde rien : une vérification sur le serveur n'affiche pas la partie.
    pub fn disabled() -> Self {
        Self {
            entries: Vec::new(),
            is_recording: false,
        }
    }

    pub(super) fn record(&mut self, prompt: String, line: &str, output: &ExecOutput) {
        if !self.is_recording {
            return;
        }
        let entry = TranscriptEntry {
            prompt,
            line: line.to_owned(),
            output: output.clone(),
        };
        // Écran effacé : ne reste que ce que la ligne affiche après `clear`.
        if output.clears_screen() {
            self.entries.clear();
            if !output.is_empty() {
                self.entries.push(entry);
            }
            return;
        }
        if self.entries.len() == MAX_ENTRIES {
            self.entries.remove(0);
        }
        self.entries.push(entry);
    }

    pub(super) fn entries(&self) -> &[TranscriptEntry] {
        &self.entries
    }
}

impl TranscriptEntry {
    pub fn prompt(&self) -> &str {
        &self.prompt
    }

    pub fn line(&self) -> &str {
        &self.line
    }

    pub fn output(&self) -> &ExecOutput {
        &self.output
    }
}
