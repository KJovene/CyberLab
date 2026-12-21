//! Limites de chaque action et de la partie entière. Les longueurs de texte sont en unités UTF-16, comme dans le
//! navigateur, sauf celles qui sont données en octets.

use cyberlab_engine::game::{RunAction, SavedAction, ScriptLanguage};
use serde::Serialize;
use serde_json::Value;

use super::RunJournal;
use super::net_call::is_valid_net_call;
use super::script_path::{PathLanguage, language_of};
use crate::domain::lenient_json::JsonShape;

const MAX_LINE_LENGTH: usize = 500;
const MAX_PATH_LENGTH: usize = 1_024;
const MAX_HOST_LENGTH: usize = 255;
const MAX_CONTENT_BYTES: usize = 100_000;
const MAX_SCRIPT_OUTPUT: usize = 20_000;
const MAX_SCRIPT_CALLS: usize = 500;

/// Imbrication d'une action ; la liste qui la contient ajoute le 127e et dernier niveau que `serde_json` relit.
const MAX_NESTING: usize = 126;
/// Éléments JSON de la partie : chacun occupe jusqu'à 700 octets une fois lu, même s'il n'en pèse que quatre. Un appel
/// réseau en compte 8, plus un par en-tête : 500 appels à 33 en-têtes en comptent 20 500.
const MAX_RUN_VALUES: usize = 100_000;

const MAX_FOREIGN_BYTES: usize = 2_048;
const MAX_TYPE_LENGTH: usize = 64;

// Pour toute la partie.
const MAX_RUN_CALLS: usize = 5_000;
const MAX_RUN_SCRIPT_LENGTH: usize = 2_000_000;
const MAX_RUN_FIX_LENGTH: usize = 1_000_000;
const MAX_RUN_FILE_BYTES: usize = 1_000_000;

/// Types que le moteur connaît : mal formée, une telle action est refusée au lieu d'être gardée.
const KNOWN_TYPES: [&str; 8] = [
    "cmd",
    "hint",
    "interrupt",
    "file-write",
    "fix-edit",
    "fix-check",
    "fix-reveal",
    "script",
];

pub(super) const MAX_JSON_BYTES: usize = {
    /// Accolades, guillemets, noms des champs et virgule d'une ligne de commande.
    const LINE_ENVELOPE: usize = 64;
    /// Un caractère de contrôle s'écrit `\u0001`.
    const LINE: usize = MAX_LINE_LENGTH * 6 + LINE_ENVELOPE;
    /// Une unité UTF-16 pèse au plus 3 octets en UTF-8.
    const LIMITED_PER_RUN: usize =
        3 * (MAX_RUN_SCRIPT_LENGTH + MAX_RUN_FIX_LENGTH) + MAX_RUN_FILE_BYTES;
    const BODY_ENVELOPE: usize = 1_024;
    // Une ligne est la plus lourde des actions limitées une à une.
    assert!(LINE > MAX_FOREIGN_BYTES);
    RunJournal::MAX_ACTIONS * LINE + LIMITED_PER_RUN + BODY_ENVELOPE
};

fn is_valid(action: &RunAction) -> bool {
    match action {
        RunAction::Cmd { line } => utf16_length(line) <= MAX_LINE_LENGTH,
        RunAction::Hint | RunAction::Interrupt | RunAction::FixCheck | RunAction::FixReveal => true,
        RunAction::FileWrite { path, content } => {
            language_of(path) == Some(PathLanguage::Bash) && content.len() <= MAX_CONTENT_BYTES
        }
        RunAction::FixEdit {
            host,
            path,
            content,
        } => {
            utf16_length(host) <= MAX_HOST_LENGTH
                && utf16_length(path) <= MAX_PATH_LENGTH
                && content.len() <= MAX_CONTENT_BYTES
        }
        RunAction::Script {
            lang,
            file,
            // Déjà vérifiés par `are_valid_calls`.
            calls: _,
            stdout,
            stderr,
            exit_code,
        } => {
            let expected = match lang {
                ScriptLanguage::Python => PathLanguage::Python,
                ScriptLanguage::Js => PathLanguage::JavaScript,
            };
            language_of(file) == Some(expected)
                && utf16_length(stdout) <= MAX_SCRIPT_OUTPUT
                && utf16_length(stderr) <= MAX_SCRIPT_OUTPUT
                && (0..=255).contains(exit_code)
        }
    }
}

fn are_valid_calls(calls: &Value) -> bool {
    let calls = calls.as_array();
    calls
        .is_some_and(|calls| calls.len() <= MAX_SCRIPT_CALLS && calls.iter().all(is_valid_net_call))
}

/// Action d'une version plus récente du jeu : gardée telle quelle, dans une limite de taille.
fn is_acceptable_foreign(value: &Value) -> bool {
    let Some(kind) = value.get("type").and_then(Value::as_str) else {
        return false;
    };
    (1..=MAX_TYPE_LENGTH).contains(&utf16_length(kind))
        && !KNOWN_TYPES.contains(&kind)
        && json(value).len() <= MAX_FOREIGN_BYTES
}

/// Ce que pèsent ensemble les actions d'une partie, dont le nombre seul ne limite pas la taille.
#[derive(Default)]
pub(super) struct RunTotals {
    values: usize,
    calls: usize,
    script_length: usize,
    fix_length: usize,
    file_bytes: usize,
}

impl RunTotals {
    /// Lit l'action suivante ; `None` si elle est invalide ou si la partie dépasse alors une limite. Son coût est mesuré
    /// avant de la construire.
    pub(super) fn read(&mut self, json: &str) -> Option<SavedAction> {
        let shape = JsonShape::of(json);
        self.values += shape.values;
        if shape.nesting > MAX_NESTING || self.values > MAX_RUN_VALUES {
            return None;
        }
        let value: Value = serde_json::from_str(json).ok()?;
        // Avant d'en faire une action, qui les copie : des appels invalides peuvent occuper des dizaines de mégaoctets.
        if value["type"] == "script" && !are_valid_calls(&value["calls"]) {
            return None;
        }
        let action = SavedAction::from(value);
        let is_accepted = match &action {
            SavedAction::Known(action) => is_valid(action) && self.accept(action),
            SavedAction::Foreign(value) => is_acceptable_foreign(value),
        };
        is_accepted.then_some(action)
    }

    /// Ajoute une action ; faux si la partie dépasse alors une limite.
    fn accept(&mut self, action: &RunAction) -> bool {
        match action {
            RunAction::Script { calls, .. } => {
                self.calls += calls.len();
                self.script_length += utf16_length(&json(action));
            }
            RunAction::FixEdit { .. } => self.fix_length += utf16_length(&json(action)),
            // La virgule qui suit l'action compte.
            RunAction::FileWrite { .. } => self.file_bytes += json(action).len() + 1,
            RunAction::Cmd { .. }
            | RunAction::Hint
            | RunAction::Interrupt
            | RunAction::FixCheck
            | RunAction::FixReveal => {}
        }
        self.calls <= MAX_RUN_CALLS
            && self.script_length <= MAX_RUN_SCRIPT_LENGTH
            && self.fix_length <= MAX_RUN_FIX_LENGTH
            && self.file_bytes <= MAX_RUN_FILE_BYTES
    }
}

pub(super) fn utf16_length(text: &str) -> usize {
    text.encode_utf16().count()
}

/// JSON compact, comme `JSON.stringify`.
pub(super) fn json(value: &impl Serialize) -> String {
    // Une action ne contient que des textes, des nombres et des clés de texte : elle s'écrit toujours.
    serde_json::to_string(value).unwrap_or_default()
}
