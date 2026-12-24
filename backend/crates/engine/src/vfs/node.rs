use std::collections::BTreeMap;

use super::arena::{NodeArena, NodeId};
use super::content::{Directory, FileContent, character_count};
use super::{Credentials, Device, NodeInfo, NodeKind, Permissions};

/// Fichier, dossier ou lien d'une machine.
#[derive(Debug, Clone)]
pub(super) struct Node {
    ino: u64,
    /// Dossier qui le contient, et son nom dans ce dossier. La racine se contient elle-même, sans nom.
    parent: NodeId,
    name: String,
    permissions: Permissions,
    mtime_ms: i64,
    content: NodeContent,
}

#[derive(Debug, Clone)]
pub(super) enum NodeContent {
    File(FileContent),
    /// `/dev/null` : se lit vide, perd ce qu'on y écrit.
    NullDevice,
    Directory(Directory),
    /// Lien symbolique, avec sa cible telle qu'écrite.
    Symlink(String),
}

impl NodeContent {
    /// Place occupée, en caractères.
    pub(super) fn characters(&self) -> u64 {
        match self {
            Self::File(file) => file.characters(),
            Self::Symlink(target) => character_count(target),
            Self::NullDevice | Self::Directory(_) => 0,
        }
    }
}

impl Node {
    /// Nœud qui n'est encore dans aucun dossier.
    pub(super) fn new(
        ino: u64,
        permissions: Permissions,
        mtime_ms: i64,
        content: NodeContent,
    ) -> Self {
        Self {
            ino,
            parent: NodeArena::ROOT,
            name: String::new(),
            permissions,
            mtime_ms,
            content,
        }
    }

    pub(super) fn ino(&self) -> u64 {
        self.ino
    }

    pub(super) fn parent(&self) -> NodeId {
        self.parent
    }

    pub(super) fn name(&self) -> &str {
        &self.name
    }

    pub(super) fn set_place(&mut self, parent: NodeId, name: String) {
        self.parent = parent;
        self.name = name;
    }

    pub(super) fn permissions(&self) -> Permissions {
        self.permissions
    }

    pub(super) fn set_permissions(&mut self, permissions: Permissions) {
        self.permissions = permissions;
    }

    pub(super) fn set_mtime_ms(&mut self, mtime_ms: i64) {
        self.mtime_ms = mtime_ms;
    }

    pub(super) fn content(&self) -> &NodeContent {
        &self.content
    }

    pub(super) fn content_mut(&mut self) -> &mut NodeContent {
        &mut self.content
    }

    pub(super) fn is_directory(&self) -> bool {
        matches!(self.content, NodeContent::Directory(_))
    }

    /// Contenu d'un dossier ; `None` pour les autres nœuds.
    pub(super) fn children(&self) -> Option<&BTreeMap<String, NodeId>> {
        match &self.content {
            NodeContent::Directory(directory) => Some(directory.children()),
            _ => None,
        }
    }

    /// Vrai pour root et pour le propriétaire, seuls à pouvoir changer les droits d'un nœud.
    pub(super) fn is_controlled_by(&self, who: &Credentials) -> bool {
        who.is_root() || who.uid() == self.permissions.owner()
    }

    pub(super) fn info(&self) -> NodeInfo {
        let (kind, size) = match &self.content {
            NodeContent::File(file) => (NodeKind::File, file.text().len() as u64),
            NodeContent::NullDevice => (NodeKind::File, 0),
            NodeContent::Directory(_) => (NodeKind::Directory, NodeInfo::DIRECTORY_SIZE),
            NodeContent::Symlink(target) => (NodeKind::Symlink, target.len() as u64),
        };
        let info = NodeInfo::new(kind, self.ino, self.permissions, self.mtime_ms, size);
        match &self.content {
            NodeContent::File(_) => info,
            NodeContent::NullDevice => info.with_device(Device::NULL),
            NodeContent::Directory(directory) => info.with_links(2 + directory.subdirectories()),
            NodeContent::Symlink(target) => info.with_target(target),
        }
    }
}
