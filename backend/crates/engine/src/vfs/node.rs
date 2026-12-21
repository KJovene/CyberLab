use std::collections::BTreeMap;

use super::Permissions;
use super::arena::NodeId;

/// Taille annoncée d'un dossier (un bloc d'ext4).
const DIRECTORY_SIZE: u64 = 4096;

/// Fichier, dossier ou lien d'une machine.
#[derive(Debug)]
pub(super) struct Node {
    ino: u64,
    permissions: Permissions,
    mtime_ms: i64,
    content: NodeContent,
}

#[derive(Debug)]
pub(super) enum NodeContent {
    File(String),
    /// `/dev/null` : se lit vide, perd ce qu'on y écrit.
    NullDevice,
    Directory(BTreeMap<String, NodeId>),
    /// Lien symbolique, avec sa cible telle qu'écrite.
    Symlink(String),
}

impl Node {
    pub(super) fn new(
        ino: u64,
        permissions: Permissions,
        mtime_ms: i64,
        content: NodeContent,
    ) -> Self {
        Self {
            ino,
            permissions,
            mtime_ms,
            content,
        }
    }

    pub(super) fn permissions(&self) -> Permissions {
        self.permissions
    }

    pub(super) fn set_permissions(&mut self, permissions: Permissions) {
        self.permissions = permissions;
    }

    pub(super) fn content(&self) -> &NodeContent {
        &self.content
    }

    pub(super) fn content_mut(&mut self) -> &mut NodeContent {
        &mut self.content
    }

    /// Contenu d'un dossier ; `None` pour les autres nœuds.
    pub(super) fn children(&self) -> Option<&BTreeMap<String, NodeId>> {
        match &self.content {
            NodeContent::Directory(children) => Some(children),
            _ => None,
        }
    }

    pub(super) fn info(&self) -> NodeInfo {
        let (kind, size) = match &self.content {
            NodeContent::File(text) => (NodeKind::File, text.len() as u64),
            NodeContent::NullDevice => (NodeKind::File, 0),
            NodeContent::Directory(_) => (NodeKind::Directory, DIRECTORY_SIZE),
            NodeContent::Symlink(target) => (NodeKind::Symlink, target.len() as u64),
        };
        NodeInfo {
            kind,
            ino: self.ino,
            permissions: self.permissions,
            mtime_ms: self.mtime_ms,
            size,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    File,
    Directory,
    Symlink,
}

/// Ce que `stat` et `lstat` renvoient d'un nœud.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NodeInfo {
    kind: NodeKind,
    ino: u64,
    permissions: Permissions,
    mtime_ms: i64,
    size: u64,
}

impl NodeInfo {
    pub fn kind(&self) -> NodeKind {
        self.kind
    }

    pub fn ino(&self) -> u64 {
        self.ino
    }

    pub fn permissions(&self) -> Permissions {
        self.permissions
    }

    /// Date de modification, en millisecondes depuis 1970 (UTC).
    pub fn mtime_ms(&self) -> i64 {
        self.mtime_ms
    }

    /// Taille en octets (UTF-8) ; pour un lien, celle de sa cible.
    pub fn size(&self) -> u64 {
        self.size
    }
}
