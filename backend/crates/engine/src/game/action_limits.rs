//! Limites de chaque action et de la partie entière, les mêmes en jeu et à la réception d'une sauvegarde. Les longueurs
//! de texte sont en unités UTF-16, comme dans le navigateur, sauf celles qui sont données en octets.

use super::{PathLanguage, RunAction, ScriptLanguage};
use crate::text::utf16_length;

const MAX_PATH_LENGTH: usize = 1_024;
const MAX_HOST_LENGTH: usize = 255;
pub(super) const MAX_CONTENT_BYTES: usize = 100_000;
const MAX_SCRIPT_OUTPUT: usize = 20_000;

impl RunAction {
    /// Longueur d'une ligne tapée.
    pub const MAX_LINE_LENGTH: usize = 500;
    /// Appels réseau d'un script.
    pub const MAX_SCRIPT_CALLS: usize = 500;

    /// L'action respecte ses limites. Les appels d'un script se vérifient à part, un à un (`is_valid_net_call`), avant
    /// d'en faire une action.
    pub fn is_within_limits(&self) -> bool {
        match self {
            Self::Cmd { line } => utf16_length(line) <= Self::MAX_LINE_LENGTH,
            Self::Hint | Self::Interrupt | Self::FixCheck | Self::FixReveal => true,
            Self::FileWrite { path, content } => {
                PathLanguage::of(path) == Some(PathLanguage::Bash)
                    && content.len() <= MAX_CONTENT_BYTES
            }
            Self::FixEdit {
                host,
                path,
                content,
            } => {
                utf16_length(host) <= MAX_HOST_LENGTH
                    && utf16_length(path) <= MAX_PATH_LENGTH
                    && content.len() <= MAX_CONTENT_BYTES
            }
            Self::Script {
                lang,
                file,
                calls,
                stdout,
                stderr,
                exit_code,
            } => {
                let expected = match lang {
                    ScriptLanguage::Python => PathLanguage::Python,
                    ScriptLanguage::Js => PathLanguage::JavaScript,
                };
                PathLanguage::of(file) == Some(expected)
                    && calls.len() <= Self::MAX_SCRIPT_CALLS
                    && utf16_length(stdout) <= MAX_SCRIPT_OUTPUT
                    && utf16_length(stderr) <= MAX_SCRIPT_OUTPUT
                    && (0..=255).contains(exit_code)
            }
        }
    }
}

/// Ce que pèsent ensemble les actions d'une partie, dont le nombre seul ne limite pas la taille.
#[derive(Debug, Clone, Default)]
pub struct RunTotals {
    values: usize,
    calls: usize,
    script_length: usize,
    fix_length: usize,
    file_bytes: usize,
}

impl RunTotals {
    /// Éléments JSON, comptés par `JsonShape` : chacun occupe jusqu'à 700 octets une fois lu, même s'il n'en pèse que
    /// quatre. Un appel réseau en compte 8, plus un par en-tête : 500 appels à 33 en-têtes en comptent 20 500.
    pub const MAX_VALUES: usize = 100_000;
    /// Appels réseau de tous les scripts.
    pub const MAX_CALLS: usize = 5_000;
    /// Longueur du JSON des actions `script`.
    pub const MAX_SCRIPT_LENGTH: usize = 2_000_000;
    /// Longueur du JSON des actions `fix-edit`.
    pub const MAX_FIX_LENGTH: usize = 1_000_000;
    /// Octets du JSON des actions `file-write`, virgules comprises.
    pub const MAX_FILE_BYTES: usize = 1_000_000;

    /// Ajoute les éléments JSON d'une action ; faux si la partie dépasse alors sa limite.
    pub fn add_values(&mut self, count: usize) -> bool {
        self.values += count;
        self.values <= Self::MAX_VALUES
    }

    /// Ajoute une action, éléments JSON à part ; faux si la partie dépasse alors une limite.
    pub fn add(&mut self, action: &RunAction) -> bool {
        match action {
            RunAction::Script { calls, .. } => {
                self.calls += calls.len();
                self.script_length += utf16_length(&json(action));
            }
            RunAction::FixEdit { .. } => self.fix_length += utf16_length(&json(action)),
            RunAction::FileWrite { .. } => self.file_bytes += journaled_bytes(action),
            RunAction::Cmd { .. }
            | RunAction::Hint
            | RunAction::Interrupt
            | RunAction::FixCheck
            | RunAction::FixReveal => {}
        }
        self.calls <= Self::MAX_CALLS
            && self.script_length <= Self::MAX_SCRIPT_LENGTH
            && self.fix_length <= Self::MAX_FIX_LENGTH
            && self.file_bytes <= Self::MAX_FILE_BYTES
    }
}

/// Octets d'une action dans un journal enregistré, avec la virgule qui la suit.
pub(super) fn journaled_bytes(action: &RunAction) -> usize {
    json(action).len() + 1
}

/// JSON compact, comme `JSON.stringify`.
fn json(action: &RunAction) -> String {
    // Une action ne contient que des textes, des nombres et des clés de texte : elle s'écrit toujours.
    serde_json::to_string(action).unwrap_or_default()
}
