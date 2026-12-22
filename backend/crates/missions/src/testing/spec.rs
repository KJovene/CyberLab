//! Description du monde d'essai : `backend/corpus/monde-essai.json`, et le sens de chaque champ dans le README du
//! corpus.

use serde::Deserialize;
use serde_json::Value;

use super::ordered::Ordered;
use super::services::ServiceSpec;

#[derive(Debug, Deserialize)]
pub(super) struct TrialSpec {
    pub(super) mission: MissionSpec,
    /// La première est celle du joueur.
    pub(super) hosts: Vec<HostSpec>,
}

#[derive(Debug, Deserialize)]
pub(super) struct MissionSpec {
    pub(super) id: String,
    pub(super) flag: String,
    pub(super) xp: u32,
    pub(super) objectives: Vec<ObjectiveSpec>,
    pub(super) paths: Vec<PathSpec>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ObjectiveSpec {
    pub(super) id: String,
    pub(super) label: String,
    pub(super) hints: [String; 3],
    pub(super) done: EventSpec,
}

#[derive(Debug, Deserialize)]
pub(super) struct PathSpec {
    pub(super) id: String,
    pub(super) label: String,
    pub(super) category: String,
    pub(super) achieved: EventSpec,
}

/// Le journal contient un événement qui a au moins ces champs, avec ces valeurs.
#[derive(Debug, Deserialize)]
#[serde(transparent)]
pub(super) struct EventSpec(pub(super) serde_json::Map<String, Value>);

#[derive(Debug, Deserialize)]
pub(super) struct HostSpec {
    pub(super) ip: String,
    pub(super) hostname: String,
    pub(super) os: String,
    pub(super) up: bool,
    pub(super) accounts: Vec<AccountSpec>,
    pub(super) directories: Vec<String>,
    pub(super) files: Ordered<TextSpec>,
    pub(super) links: Ordered<String>,
    pub(super) attributes: Ordered<AttributesSpec>,
    pub(super) cron: Ordered<TextSpec>,
    pub(super) processes: Vec<ProcessSpec>,
    pub(super) watches: Vec<WatchSpec>,
    pub(super) services: Vec<ServiceSpec>,
}

/// Fichier surveillé.
#[derive(Debug, Deserialize)]
pub(super) struct WatchSpec {
    pub(super) path: String,
    pub(super) check: String,
    pub(super) test: FileTestSpec,
    /// Sa disparition compte aussi.
    #[serde(default)]
    pub(super) absent: bool,
    /// Nom du test de ce qu'un script y a écrit.
    pub(super) script: Option<String>,
}

/// Ce que le contenu d'un fichier surveillé doit vérifier.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum FileTestSpec {
    Contains(String),
    Equals(String),
    Differs(String),
}

impl FileTestSpec {
    pub(super) fn accepts(&self, content: &str) -> bool {
        match self {
            Self::Contains(text) => content.contains(text.as_str()),
            Self::Equals(text) => content == text,
            Self::Differs(text) => content != text,
        }
    }
}

/// Processus qui tourne au début de la partie.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProcessSpec {
    pub(super) pid: u32,
    pub(super) ppid: u32,
    pub(super) user: String,
    pub(super) command: String,
    pub(super) started_seconds_ago: i64,
    pub(super) cpu: f64,
    pub(super) mem: f64,
    pub(super) stat: Option<String>,
    pub(super) service: Option<String>,
    pub(super) respawn: Option<RespawnSpec>,
    pub(super) tty: Option<String>,
    pub(super) from: Option<String>,
    pub(super) vsz: Option<u64>,
    pub(super) rss: Option<u64>,
    #[serde(default)]
    pub(super) kernel: bool,
}

/// `true` : toujours relancé ; `{ "cron": texte }` : tant qu'une tâche de cron lance ce texte.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum RespawnSpec {
    Always(bool),
    Cron { cron: String },
}

#[derive(Debug, Deserialize)]
pub(super) struct AccountSpec {
    pub(super) user: String,
    pub(super) password: String,
    pub(super) uid: Option<u32>,
    pub(super) gid: Option<u32>,
    #[serde(default)]
    pub(super) groups: Vec<String>,
    pub(super) home: Option<String>,
    pub(super) shell: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AttributesSpec {
    pub(super) owner: Option<u32>,
    pub(super) group: Option<u32>,
    /// En octal.
    pub(super) mode: Option<String>,
    pub(super) modified_seconds_ago: Option<i64>,
}

/// Texte tel quel, ou lignes terminées chacune par un retour à la ligne.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum TextSpec {
    Whole(String),
    Lines(Vec<String>),
}

impl TextSpec {
    pub(super) fn text(&self) -> String {
        match self {
            Self::Whole(text) => text.clone(),
            Self::Lines(lines) => lines.iter().map(|line| format!("{line}\n")).collect(),
        }
    }
}
