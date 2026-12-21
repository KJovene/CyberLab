use cyberlab_engine::game::{JsonShape, RunAction, RunTotals, SavedAction, is_valid_net_call};
use cyberlab_engine::text::utf16_length;
use serde_json::Value;

use super::RunJournal;

/// Imbrication d'une action ; la liste qui la contient ajoute le 127e et dernier niveau que `serde_json` relit.
const MAX_NESTING: usize = 126;
const MAX_FOREIGN_BYTES: usize = 2_048;
const MAX_TYPE_LENGTH: usize = 64;

pub(super) const MAX_JSON_BYTES: usize = {
    /// Accolades, guillemets, noms des champs et virgule d'une ligne de commande.
    const LINE_ENVELOPE: usize = 64;
    /// Un caractère de contrôle s'écrit `\u0001`.
    const LINE: usize = RunAction::MAX_LINE_LENGTH * 6 + LINE_ENVELOPE;
    /// Une unité UTF-16 pèse au plus 3 octets en UTF-8.
    const LIMITED_PER_RUN: usize =
        3 * (RunTotals::MAX_SCRIPT_LENGTH + RunTotals::MAX_FIX_LENGTH) + RunTotals::MAX_FILE_BYTES;
    const BODY_ENVELOPE: usize = 1_024;
    // Une ligne est la plus lourde des actions limitées une à une.
    assert!(LINE > MAX_FOREIGN_BYTES);
    RunJournal::MAX_ACTIONS * LINE + LIMITED_PER_RUN + BODY_ENVELOPE
};

/// Lit une à une les actions reçues, selon les limites du jeu (`cyberlab_engine::game`).
#[derive(Default)]
pub(super) struct ActionReader {
    totals: RunTotals,
}

impl ActionReader {
    /// Lit l'action suivante ; `None` si elle est invalide ou si la partie dépasse alors une limite. Son coût est mesuré
    /// avant de la construire.
    pub(super) fn read(&mut self, json: &str) -> Option<SavedAction> {
        let shape = JsonShape::of(json);
        if shape.nesting > MAX_NESTING || !self.totals.add_values(shape.values) {
            return None;
        }
        let value: Value = serde_json::from_str(json).ok()?;
        // Avant d'en faire une action, qui les copie : des appels invalides peuvent occuper des dizaines de mégaoctets.
        if value["type"] == "script" && !are_valid_calls(&value["calls"]) {
            return None;
        }
        let action = SavedAction::from(value);
        let is_accepted = match &action {
            SavedAction::Known(action) => action.is_within_limits() && self.totals.add(action),
            SavedAction::Foreign(value) => is_acceptable_foreign(value),
        };
        is_accepted.then_some(action)
    }
}

fn are_valid_calls(calls: &Value) -> bool {
    calls.as_array().is_some_and(|calls| {
        calls.len() <= RunAction::MAX_SCRIPT_CALLS && calls.iter().all(is_valid_net_call)
    })
}

/// Action d'une version plus récente du jeu : gardée telle quelle, dans une limite de taille. D'un type que le moteur
/// connaît, elle est mal formée et donc refusée.
fn is_acceptable_foreign(value: &Value) -> bool {
    let Some(kind) = value.get("type").and_then(Value::as_str) else {
        return false;
    };
    (1..=MAX_TYPE_LENGTH).contains(&utf16_length(kind))
        && !RunAction::TYPES.contains(&kind)
        && value.to_string().len() <= MAX_FOREIGN_BYTES
}
