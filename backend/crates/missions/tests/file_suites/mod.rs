//! Rejeu d'une suite d'opérations sur un disque, enregistrée par le moteur TypeScript, et comparaison. Commun au corpus
//! (`files_corpus.rs`) et à la comparaison aléatoire (`examples/fuzz.rs`).

mod operation;

use std::collections::BTreeMap;

use cyberlab_engine::vfs::{Credentials, NodeInfo, Vfs, VfsError};
use operation::{Operation, emojis, texts};

use cyberlab_missions::testing::nodes::{all_nodes, node_fields};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::json_difference::difference;
use cyberlab_missions::testing::short_form::short_list;

/// Liens suivis au plus pour écrire à travers eux.
const MAX_LINKS: usize = 40;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSuite {
    pub name: String,
    started_at_ms: i64,
    users: BTreeMap<String, Identity>,
    operations: Vec<RecordedOperation>,
    tree: Value,
}

#[derive(Deserialize)]
struct Identity {
    uid: u32,
    gid: u32,
    groups: Vec<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordedOperation {
    #[serde(flatten)]
    operation: Operation,
    who: String,
    at_ms: i64,
    #[serde(default)]
    result: Value,
    error: Option<String>,
}

/// Résultat d'une comparaison.
pub enum Verdict {
    Same,
    /// Opération pour laquelle `DIVERGENCES.md` accepte un autre résultat : la suite n'est pas comparée.
    AcceptedDifference,
    /// Première différence.
    Different(String),
}

/// Rejoue une suite sur un disque neuf : résultat ou erreur de chaque opération, puis arbre final.
pub fn compare(suite: &FileSuite) -> Verdict {
    let mut vfs = Vfs::new(suite.started_at_ms);
    let mut last_steps = 0;
    for (i, recorded) in suite.operations.iter().enumerate() {
        let identity = &suite.users[&recorded.who];
        let groups = identity.groups.clone();
        let who = Credentials::new(&recorded.who, identity.uid, identity.gid, groups);
        let through_dot_link = writes_through_dot_link(&vfs, &recorded.operation);

        let steps = vfs.steps();
        let outcome = recorded
            .operation
            .apply(&mut vfs, &who, recorded.at_ms, last_steps);
        last_steps = vfs.steps() - steps;

        let expected = match &recorded.error {
            Some(code) => json!({ "error": code }),
            None => json!({ "result": recorded.result }),
        };
        let actual = match outcome {
            Ok(_) if matches!(recorded.operation, Operation::Usage {}) => {
                json!({ "result": vfs.used_space() + emojis(&vfs) })
            }
            Ok(result) => json!({ "result": result }),
            Err(error) => json!({ "error": code(error) }),
        };
        let place = format!("{}, opération {}", suite.name, i + 1);
        if let Some(difference) = difference(&place, &expected, &actual) {
            return if through_dot_link {
                Verdict::AcceptedDifference
            } else {
                Verdict::Different(difference)
            };
        }
    }
    let place = |what: &str| format!("{}, {what}", suite.name);
    let nodes = all_nodes(&vfs);
    let counts = json!([vfs.node_count(), vfs.used_space()]);
    let found = difference(&place("arbre final"), &suite.tree, &tree_of(&nodes))
        .or_else(|| difference(&place("comptes"), &recount(&vfs, &nodes), &counts));
    found.map_or(Verdict::Same, Verdict::Different)
}

/// Écrire à travers un lien qui désigne `.` ou `..` : le moteur TypeScript crée un fichier de ce nom.
fn writes_through_dot_link(vfs: &Vfs, operation: &Operation) -> bool {
    let root = Credentials::root();
    let mut path = operation.written_path().unwrap_or_default();
    for _ in 0..MAX_LINKS {
        let Ok(info) = vfs.lstat(&path, &root) else {
            return false;
        };
        let Some(target) = info.target() else {
            return false;
        };
        let last = target.split('/').rfind(|name| !name.is_empty());
        if last == Some(".") || last == Some("..") {
            return true;
        }
        let directory = path.rsplit_once('/').map_or("", |(before, _)| before);
        path = if target.starts_with('/') {
            target.to_owned()
        } else {
            format!("{directory}/{target}")
        };
    }
    false
}

/// Arbre final, au format du corpus.
fn tree_of(nodes: &[(String, NodeInfo)]) -> Value {
    let described = nodes.iter().map(|(path, info)| {
        let mut node = node_fields(info);
        node["path"] = json!(path);
        node
    });
    short_list(described.collect())
}

/// Nombre de nœuds et place occupée, recomptés sur tout le disque.
fn recount(vfs: &Vfs, nodes: &[(String, NodeInfo)]) -> Value {
    let used: usize = texts(vfs, nodes).map(|text| text.chars().count()).sum();
    json!([nodes.len() - 1, used])
}

/// Code du noyau d'une erreur.
fn code(error: VfsError) -> &'static str {
    match error {
        VfsError::NotFound => "ENOENT",
        VfsError::IsADirectory => "EISDIR",
        VfsError::NotADirectory => "ENOTDIR",
        VfsError::AlreadyExists => "EEXIST",
        VfsError::NoSpaceLeft => "ENOSPC",
        VfsError::PermissionDenied => "EACCES",
        VfsError::NotPermitted => "EPERM",
        VfsError::TooManyLinks => "ELOOP",
        VfsError::NameTooLong => "ENAMETOOLONG",
        VfsError::DirectoryNotEmpty => "ENOTEMPTY",
        VfsError::InvalidArgument => "EINVAL",
        VfsError::Busy => "EBUSY",
    }
}
