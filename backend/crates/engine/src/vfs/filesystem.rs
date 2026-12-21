use std::collections::BTreeMap;

use super::arena::{NodeArena, NodeId};
use super::node::NodeContent;
use super::walk::FinalLink;
use super::{Credentials, NodeInfo, NodeKind, Permissions, VfsError, path};

/// Taille maximale d'un fichier, en caractères Unicode (le moteur TypeScript compte en unités UTF-16).
pub(super) const MAX_FILE_SIZE: u64 = 256 * 1024;
/// Place d'une machine, en caractères : contenu des fichiers et cibles des liens.
pub(super) const MAX_TOTAL_SIZE: u64 = 4 * 1024 * 1024;
/// Fichiers, dossiers et liens d'une machine, au plus (racine non comptée).
pub(super) const MAX_NODES: usize = 10_000;

const DIRECTORY_MODE: u32 = 0o755;
const FILE_MODE: u32 = 0o644;
const LINK_MODE: u32 = 0o777;

/// Système de fichiers d'une machine.
///
/// Les lectures se font sous une identité donnée. Les écritures sont celles du monde : elles ont les droits
/// de root, et ce qu'elles créent prend le propriétaire et le groupe de son dossier.
///
/// Les chemins attendus sont absolus : voir [`Vfs::resolve`].
#[derive(Debug)]
pub struct Vfs {
    nodes: NodeArena,
    /// Place occupée, en caractères.
    used: u64,
    /// Date donnée aux nœuds créés.
    created_at_ms: i64,
}

impl Vfs {
    /// Machine neuve : `/tmp` et `/dev/null` seulement.
    pub fn new(created_at_ms: i64) -> Self {
        let owned_by_root = |mode| Permissions::new(0, 0, mode);
        let directory = || NodeContent::Directory(BTreeMap::new());
        let mut nodes = NodeArena::new(owned_by_root(DIRECTORY_MODE), created_at_ms);
        let mut add = |parent, name: &str, mode, content| {
            nodes.add_child(
                parent,
                name.to_owned(),
                owned_by_root(mode),
                created_at_ms,
                content,
            )
        };
        add(NodeArena::ROOT, "tmp", 0o1777, directory());
        let dev = add(NodeArena::ROOT, "dev", DIRECTORY_MODE, directory());
        add(dev, "null", 0o666, NodeContent::NullDevice);
        Self {
            nodes,
            used: 0,
            created_at_ms,
        }
    }

    /// Chemin absolu et simplifié (`.`, `..`, `~`) d'un chemin écrit depuis le dossier `cwd`.
    pub fn resolve(cwd: &str, path: &str, home: &str) -> String {
        path::resolve(cwd, path, home)
    }

    /// Contenu d'un fichier, liens suivis.
    pub fn read(&self, path: &str, who: &Credentials) -> Result<&str, VfsError> {
        let node = self.nodes.get(self.find(path, who, FinalLink::Follow)?);
        if !node.permissions().readable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        match node.content() {
            NodeContent::File(text) => Ok(text),
            NodeContent::NullDevice => Ok(""),
            NodeContent::Directory(_) => Err(VfsError::IsADirectory),
            NodeContent::Symlink(_) => Err(VfsError::NotFound),
        }
    }

    /// Noms contenus dans un dossier, triés.
    pub fn list(&self, path: &str, who: &Credentials) -> Result<Vec<&str>, VfsError> {
        let node = self.nodes.get(self.find(path, who, FinalLink::Follow)?);
        let children = node.children().ok_or(VfsError::NotADirectory)?;
        if !node.permissions().readable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        Ok(children.keys().map(String::as_str).collect())
    }

    /// Informations d'un nœud, liens suivis.
    pub fn stat(&self, path: &str, who: &Credentials) -> Result<NodeInfo, VfsError> {
        let id = self.find(path, who, FinalLink::Follow)?;
        Ok(self.nodes.get(id).info())
    }

    /// Informations d'un nœud, sans suivre un lien final.
    pub fn lstat(&self, path: &str, who: &Credentials) -> Result<NodeInfo, VfsError> {
        let id = self.find(path, who, FinalLink::Keep)?;
        Ok(self.nodes.get(id).info())
    }

    /// Refuse un opérande écrit avec un `/` final (`f/`) s'il existe sans être un dossier. `path` est
    /// l'opérande résolu ; s'il est introuvable, l'erreur viendra de l'opération elle-même.
    pub fn check_trailing_slash(
        &self,
        operand: &str,
        path: &str,
        who: &Credentials,
    ) -> Result<(), VfsError> {
        match self.stat(path, who) {
            Ok(info) if operand.ends_with('/') && info.kind() != NodeKind::Directory => {
                Err(VfsError::NotADirectory)
            }
            _ => Ok(()),
        }
    }

    /// Écrit un fichier, créé s'il n'existe pas ; un fichier existant garde ses droits.
    pub fn write(&mut self, path: &str, content: &str) -> Result<(), VfsError> {
        let location = self.locate(path, &Credentials::root(), FinalLink::Follow)?;
        let existing = location.node.map(|id| (id, self.nodes.get(id).content()));
        let previous = match existing {
            Some((_, NodeContent::NullDevice)) => return Ok(()),
            Some((id, NodeContent::File(text))) => Some((id, character_count(text))),
            Some(_) => return Err(VfsError::IsADirectory),
            None => None,
        };
        let size = character_count(content);
        if size > MAX_FILE_SIZE {
            return Err(VfsError::NoSpaceLeft);
        }
        let content = NodeContent::File(content.to_owned());
        let Some((id, previous_size)) = previous else {
            return self.create(location.parent, location.name, FILE_MODE, content);
        };
        self.occupy(previous_size, size)?;
        *self.nodes.get_mut(id).content_mut() = content;
        Ok(())
    }

    /// Crée les dossiers manquants d'un chemin (`mkdir -p`).
    pub fn create_directories(&mut self, path: &str) -> Result<(), VfsError> {
        let root = Credentials::root();
        let mut walked = String::new();
        let mut names = path::components(path).peekable();
        while let Some(name) = names.next() {
            walked.push('/');
            walked.push_str(name);
            let location = self.locate(&walked, &root, FinalLink::Keep)?;
            if location.node.is_none() {
                let content = NodeContent::Directory(BTreeMap::new());
                self.create(location.parent, location.name, DIRECTORY_MODE, content)?;
                continue;
            }
            match self.stat(&walked, &root) {
                Ok(info) if info.kind() == NodeKind::Directory => {}
                Ok(_) if names.peek().is_some() => return Err(VfsError::NotADirectory),
                // `NotFound` : lien cassé, dont le nom est pris.
                Ok(_) | Err(VfsError::NotFound) => return Err(VfsError::AlreadyExists),
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    /// Crée à `path` un lien symbolique vers `target`.
    pub fn symlink(&mut self, target: &str, path: &str) -> Result<(), VfsError> {
        path::check_path_length(target)?;
        let location = self.locate(path, &Credentials::root(), FinalLink::Keep)?;
        if location.node.is_some() {
            return Err(VfsError::AlreadyExists);
        }
        let content = NodeContent::Symlink(target.to_owned());
        self.create(location.parent, location.name, LINK_MODE, content)
    }

    /// Change le propriétaire, le groupe et le mode d'un nœud, sans suivre un lien final.
    pub fn set_permissions(
        &mut self,
        path: &str,
        permissions: Permissions,
    ) -> Result<(), VfsError> {
        let id = self.find(path, &Credentials::root(), FinalLink::Keep)?;
        self.nodes.get_mut(id).set_permissions(permissions);
        Ok(())
    }

    /// Donne un nœud et tout ce qu'il contient à un propriétaire et à un groupe ; les modes ne changent pas.
    pub fn assign_tree(&mut self, path: &str, owner: u32, group: u32) -> Result<(), VfsError> {
        let mut pending = vec![self.find(path, &Credentials::root(), FinalLink::Keep)?];
        while let Some(id) = pending.pop() {
            let node = self.nodes.get_mut(id);
            let mode = node.permissions().mode();
            node.set_permissions(Permissions::new(owner, group, mode));
            pending.extend(node.children().into_iter().flat_map(BTreeMap::values));
        }
        Ok(())
    }

    pub(super) fn nodes(&self) -> &NodeArena {
        &self.nodes
    }

    /// Ajoute un nœud à un dossier, au nom du propriétaire de ce dossier, s'il reste de la place.
    fn create(
        &mut self,
        parent: NodeId,
        name: String,
        mode: u32,
        content: NodeContent,
    ) -> Result<(), VfsError> {
        if self.nodes.len() > MAX_NODES {
            return Err(VfsError::NoSpaceLeft);
        }
        let size = match &content {
            NodeContent::File(text) | NodeContent::Symlink(text) => character_count(text),
            NodeContent::NullDevice | NodeContent::Directory(_) => 0,
        };
        self.occupy(0, size)?;
        let permissions = self.nodes.get(parent).permissions().with_mode(mode);
        self.nodes
            .add_child(parent, name, permissions, self.created_at_ms, content);
        Ok(())
    }

    /// Remplace `previous` caractères par `size` dans la place occupée.
    fn occupy(&mut self, previous: u64, size: u64) -> Result<(), VfsError> {
        let used = self.used - previous + size;
        if used > MAX_TOTAL_SIZE {
            return Err(VfsError::NoSpaceLeft);
        }
        self.used = used;
        Ok(())
    }
}

fn character_count(text: &str) -> u64 {
    text.chars().count() as u64
}
