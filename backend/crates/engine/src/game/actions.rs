use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Action d'une partie que cette version connaît.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum RunAction {
    /// Ligne tapée au terminal.
    Cmd { line: String },
    /// Bouton « Indice ».
    Hint,
    /// Ctrl+C pendant qu'un programme attend une saisie.
    Interrupt,
    /// Script bash de l'onglet Code, écrit dans `~/scripts`.
    FileWrite { path: String, content: String },
    /// Nouveau contenu d'un fichier à corriger.
    FixEdit {
        host: String,
        path: String,
        content: String,
    },
    /// Vérification de la correction.
    FixCheck,
    /// Affichage du correctif de référence.
    FixReveal,
    /// Script Python ou JavaScript : ses appels réseau et sa sortie, jamais son code.
    Script {
        lang: ScriptLanguage,
        file: String,
        /// Gardés tels quels : ce moteur ne les rejoue pas encore.
        #[cfg_attr(feature = "typescript", ts(type = "unknown[]"))]
        calls: Vec<Value>,
        stdout: String,
        stderr: String,
        exit_code: i64,
    },
}

impl RunAction {
    /// Valeurs du champ `type`, dans l'ordre des variantes (un test compare cette liste à l'énumération).
    pub const TYPES: [&str; 8] = [
        "cmd",
        "hint",
        "interrupt",
        "file-write",
        "fix-edit",
        "fix-check",
        "fix-reveal",
        "script",
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum ScriptLanguage {
    Python,
    Js,
}

/// Élément du journal d'une partie enregistrée.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(from = "Value", untagged)]
pub enum SavedAction {
    Known(RunAction),
    /// D'un type inconnu ou mal formée : gardée telle quelle, sans effet, pour qu'une sauvegarde faite par
    /// une version plus récente ne perde rien.
    Foreign(
        #[cfg_attr(
            feature = "typescript",
            ts(type = "{ type: string, [field: string]: unknown }")
        )]
        Value,
    ),
}

impl SavedAction {
    /// Une modification de fichier à corriger, même mal formée, ne lit jamais l'heure : elle seule n'avance pas
    /// l'horloge.
    pub(super) fn advances_clock(&self) -> bool {
        match self {
            Self::Known(action) => !matches!(action, RunAction::FixEdit { .. }),
            Self::Foreign(value) => value["type"] != "fix-edit",
        }
    }
}

impl From<Value> for SavedAction {
    fn from(value: Value) -> Self {
        match RunAction::deserialize(&value) {
            Ok(action) => Self::Known(action),
            Err(_) => Self::Foreign(value),
        }
    }
}
