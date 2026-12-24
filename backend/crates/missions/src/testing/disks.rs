//! Empreinte des disques : « Empreinte des disques » de `backend/corpus/README.md`.

use cyberlab_engine::vfs::{Credentials, NodeKind, Vfs};
use cyberlab_engine::world::World;
use serde_json::{Map, Value, json};

use super::nodes::{all_nodes, node_fields};
use super::short_form::fnv1a32;

/// Chaque nœud du disque, un dossier avant son contenu, en JSON.
pub fn disk_nodes(files: &Vfs) -> Vec<Value> {
    let root = Credentials::root();
    let nodes = all_nodes(files).into_iter();
    nodes
        .map(|(path, info)| {
            let mut node = node_fields(&info);
            node["path"] = json!(path);
            if info.kind() == NodeKind::File {
                node["content"] = json!(files.read(&path, &root).unwrap_or_default());
            }
            node
        })
        .collect()
}

/// Empreinte du disque de chaque machine, par adresse.
pub fn disk_hashes(world: &World) -> Value {
    let hashes: Map<String, Value> = world
        .hosts()
        .map(|(_, host)| {
            let lines: String = disk_nodes(host.files())
                .iter()
                .map(|node| format!("{node}\n"))
                .collect();
            (host.ip().to_owned(), json!(fnv1a32(&lines)))
        })
        .collect();
    Value::Object(hashes)
}
