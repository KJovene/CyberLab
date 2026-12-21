use std::collections::BTreeMap;

use super::Permissions;
use super::node::{Node, NodeContent};

/// Numéro de la racine sur un système de fichiers ext4 ; les nœuds suivants prennent les numéros d'après.
const FIRST_INO: u64 = 2;

/// Position d'un nœud dans l'arène de sa machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct NodeId(u32);

/// Tous les nœuds d'une machine, désignés par leur position : aucun nœud n'en référence un autre.
#[derive(Debug)]
pub(super) struct NodeArena {
    nodes: Vec<Node>,
    next_ino: u64,
}

impl NodeArena {
    pub(super) const ROOT: NodeId = NodeId(0);

    /// Arène qui ne contient que la racine.
    pub(super) fn new(root: Permissions, mtime_ms: i64) -> Self {
        let mut arena = Self {
            nodes: Vec::new(),
            next_ino: FIRST_INO,
        };
        arena.insert(root, mtime_ms, NodeContent::Directory(BTreeMap::new()));
        arena
    }

    pub(super) fn get(&self, id: NodeId) -> &Node {
        &self.nodes[id.0 as usize]
    }

    pub(super) fn get_mut(&mut self, id: NodeId) -> &mut Node {
        &mut self.nodes[id.0 as usize]
    }

    /// Nombre de nœuds, racine comprise.
    pub(super) fn len(&self) -> usize {
        self.nodes.len()
    }

    /// Crée un nœud sous le nom `name` dans le dossier `parent`.
    pub(super) fn add_child(
        &mut self,
        parent: NodeId,
        name: String,
        permissions: Permissions,
        mtime_ms: i64,
        content: NodeContent,
    ) -> NodeId {
        let child = self.insert(permissions, mtime_ms, content);
        if let NodeContent::Directory(children) = self.get_mut(parent).content_mut() {
            children.insert(name, child);
        }
        child
    }

    fn insert(&mut self, permissions: Permissions, mtime_ms: i64, content: NodeContent) -> NodeId {
        // Pas de débordement : `Vfs` borne le nombre de nœuds bien avant.
        let id = NodeId(self.nodes.len() as u32);
        let node = Node::new(self.next_ino, permissions, mtime_ms, content);
        self.nodes.push(node);
        self.next_ino += 1;
        id
    }
}
