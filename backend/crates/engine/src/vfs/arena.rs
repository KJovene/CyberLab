use std::rc::Rc;

use super::Permissions;
use super::content::{Directory, FileContent};
use super::node::{Node, NodeContent};

/// Numéro de la racine sur un système de fichiers ext4 ; les nœuds suivants prennent les numéros d'après.
const FIRST_INO: u64 = 2;
/// Numéro d'une place libre, comme sur Linux : aucun nœud ne le porte.
const FREE_INO: u64 = 0;

/// Fichiers, dossiers et liens d'une machine, au plus (racine non comptée).
pub(super) const MAX_NODES: u64 = 10_000;

/// Position d'un nœud dans l'arène de sa machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct NodeId(u32);

/// Tous les nœuds d'une machine, désignés par leur position. La place d'un nœud supprimé resservira ; son numéro,
/// jamais.
#[derive(Debug, Clone)]
pub(super) struct NodeArena {
    /// Partagés avec une copie de l'arène : un nœud n'est recopié que si l'une des deux le change.
    nodes: Vec<Rc<Node>>,
    free: Vec<NodeId>,
    next_ino: u64,
}

impl NodeArena {
    pub(super) const ROOT: NodeId = NodeId(0);

    /// Arène qui ne contient que la racine.
    pub(super) fn new(root: Permissions, now_ms: i64) -> Self {
        let content = NodeContent::Directory(Directory::default());
        Self {
            nodes: vec![Rc::new(Node::new(FIRST_INO, root, now_ms, content))],
            free: Vec::new(),
            next_ino: FIRST_INO + 1,
        }
    }

    pub(super) fn get(&self, id: NodeId) -> &Node {
        &self.nodes[id.0 as usize]
    }

    pub(super) fn get_mut(&mut self, id: NodeId) -> &mut Node {
        Rc::make_mut(&mut self.nodes[id.0 as usize])
    }

    /// Nombre de nœuds, racine non comptée.
    pub(super) fn count(&self) -> u64 {
        (self.nodes.len() - self.free.len() - 1) as u64
    }

    /// Nœud qui porte le numéro `ino`.
    pub(super) fn find(&self, ino: u64) -> Option<NodeId> {
        let node = self.nodes.iter().zip(0..).find(|(node, _)| {
            let is_free = node.ino() == FREE_INO;
            !is_free && node.ino() == ino
        });
        node.map(|(_, position)| NodeId(position))
    }

    /// Crée un nœud sous le nom `name` dans le dossier `parent` ; `None` si la machine n'a plus de place.
    pub(super) fn create_child(
        &mut self,
        parent: NodeId,
        name: String,
        permissions: Permissions,
        now_ms: i64,
        content: NodeContent,
    ) -> Option<NodeId> {
        // Un numéro est pris même si la place manque, comme dans le moteur TypeScript.
        let ino = self.next_ino;
        self.next_ino += 1;
        if self.count() >= MAX_NODES {
            return None;
        }
        let child = self.insert(Node::new(ino, permissions, now_ms, content));
        self.attach(parent, name, child, now_ms);
        Some(child)
    }

    /// Supprime un nœud : un fichier, un lien ou un dossier vide.
    pub(super) fn remove(&mut self, id: NodeId, now_ms: i64) {
        self.detach(id, now_ms);
        let content = NodeContent::File(FileContent::default());
        *self.get_mut(id) = Node::new(FREE_INO, Permissions::new(0, 0, 0), 0, content);
        self.free.push(id);
    }

    /// Met un nœud sous le nom `name` dans le dossier `parent`.
    pub(super) fn relocate(&mut self, id: NodeId, parent: NodeId, name: String, now_ms: i64) {
        self.detach(id, now_ms);
        self.attach(parent, name, id, now_ms);
    }

    /// Vrai si `id` est le nœud `ancestor`, ou se trouve dedans à n'importe quelle profondeur.
    pub(super) fn is_inside(&self, mut id: NodeId, ancestor: NodeId) -> bool {
        while id != ancestor && id != Self::ROOT {
            id = self.get(id).parent();
        }
        id == ancestor
    }

    /// Nombre de composants du chemin réel d'un nœud.
    pub(super) fn depth_of(&self, mut id: NodeId) -> u64 {
        let mut depth = 0;
        while id != Self::ROOT {
            id = self.get(id).parent();
            depth += 1;
        }
        depth
    }

    /// Chemin réel d'un nœud.
    pub(super) fn path_of(&self, mut id: NodeId) -> String {
        let mut names = Vec::new();
        while id != Self::ROOT {
            let node = self.get(id);
            names.push(node.name());
            id = node.parent();
        }
        names.reverse();
        format!("/{}", names.join("/"))
    }

    fn insert(&mut self, node: Node) -> NodeId {
        if let Some(id) = self.free.pop() {
            self.nodes[id.0 as usize] = Rc::new(node);
            return id;
        }
        // Pas de débordement : au plus `MAX_NODES` nœuds.
        let id = NodeId(self.nodes.len() as u32);
        self.nodes.push(Rc::new(node));
        id
    }

    fn attach(&mut self, parent: NodeId, name: String, child: NodeId, now_ms: i64) {
        let node = self.get_mut(child);
        node.set_place(parent, name.clone());
        let is_directory = node.is_directory();
        self.change_children(parent, now_ms, |directory| {
            directory.insert(name, child, is_directory);
        });
    }

    fn detach(&mut self, child: NodeId, now_ms: i64) {
        let node = self.get(child);
        let (parent, name, is_directory) =
            (node.parent(), node.name().to_owned(), node.is_directory());
        self.change_children(parent, now_ms, |directory| {
            directory.remove(&name, is_directory);
        });
    }

    /// Change ce que contient un dossier, donc sa date.
    fn change_children(&mut self, id: NodeId, now_ms: i64, change: impl FnOnce(&mut Directory)) {
        let node = self.get_mut(id);
        if let NodeContent::Directory(directory) = node.content_mut() {
            change(directory);
            node.set_mtime_ms(now_ms);
        }
    }
}
