//! Nœuds d'un disque, comme les décrivent les suites de fichiers et l'empreinte des disques.

use std::ops::ControlFlow;

use cyberlab_engine::vfs::{NodeInfo, NodeKind, Vfs};
use serde_json::{Value, json};

/// Tous les nœuds d'un disque, un dossier avant son contenu.
pub fn all_nodes(vfs: &Vfs) -> Vec<(String, NodeInfo)> {
    let mut nodes = Vec::new();
    let _ = vfs.visit_tree("/", |entry| {
        nodes.push((entry.real_path(), entry.info()));
        ControlFlow::<()>::Continue(())
    });
    nodes
}

/// Ce que l'arbre final garde d'un nœud, hormis son chemin.
pub fn node_fields(info: &NodeInfo) -> Value {
    let kind = match info.kind() {
        NodeKind::File => "file",
        NodeKind::Directory => "dir",
        NodeKind::Symlink => "symlink",
    };
    let permissions = info.permissions();
    let mut node = json!({
        "kind": kind,
        "ino": info.ino(),
        "owner": permissions.owner(),
        "group": permissions.group(),
        "mode": format!("{:o}", permissions.mode()),
        "mtimeMs": info.mtime_ms(),
        "size": info.size(),
    });
    if let Some(target) = info.target() {
        node["target"] = json!(target);
    }
    node
}
