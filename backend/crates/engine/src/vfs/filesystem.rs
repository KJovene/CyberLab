use std::cell::Cell;

use super::arena::{NodeArena, NodeId};
use super::content::Directory;
use super::node::NodeContent;
use super::write::DIRECTORY_MODE;
use super::{Credentials, FinalLink, NodeInfo, NodeKind, Permissions, VfsError, path};

/// Système de fichiers d'une machine.
///
/// Une lecture se fait sous une identité donnée ; une écriture, au nom d'un [`Author`](super::Author), qui dit
/// aussi quand. Les chemins attendus sont absolus : voir [`Vfs::resolve`].
#[derive(Debug, Clone)]
pub struct Vfs {
    pub(super) nodes: NodeArena,
    /// Place occupée, en caractères.
    pub(super) used: u64,
    /// Composants de chemin parcourus. Une `Cell`, car une lecture compte aussi, sans rien changer au disque.
    steps: Cell<u64>,
}

impl Vfs {
    /// Machine neuve : `/tmp` et `/dev/null` seulement.
    pub fn new(created_at_ms: i64) -> Self {
        let owned_by_root = |mode| Permissions::new(0, 0, mode);
        let directory = || NodeContent::Directory(Directory::default());
        let mut nodes = NodeArena::new(owned_by_root(DIRECTORY_MODE), created_at_ms);
        let mut add = |parent, name: &str, mode, content| {
            let permissions = owned_by_root(mode);
            nodes.create_child(parent, name.to_owned(), permissions, created_at_ms, content)
        };
        add(NodeArena::ROOT, "tmp", 0o1777, directory());
        if let Some(dev) = add(NodeArena::ROOT, "dev", DIRECTORY_MODE, directory()) {
            add(dev, "null", 0o666, NodeContent::NullDevice);
        }
        Self {
            nodes,
            used: 0,
            steps: Cell::new(0),
        }
    }

    /// Chemin absolu et simplifié (`.`, `..`, `~`) d'un chemin écrit depuis le dossier `cwd`.
    pub fn resolve(cwd: &str, path: &str, home: &str) -> String {
        Self::resolve_counting(cwd, path, home, &mut 0)
    }

    /// Le même, en ajoutant à `work` le travail de le lire, en caractères.
    pub(crate) fn resolve_counting(cwd: &str, path: &str, home: &str, work: &mut u64) -> String {
        path::resolve(cwd, path, home, work)
    }

    /// Contenu d'un fichier, liens suivis.
    pub fn read(&self, path: &str, who: &Credentials) -> Result<&str, VfsError> {
        let node = self.nodes.get(self.find(path, who, FinalLink::Follow)?);
        if !node.permissions().readable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        match node.content() {
            NodeContent::File(file) => Ok(file.text()),
            NodeContent::NullDevice => Ok(""),
            NodeContent::Directory(_) => Err(VfsError::IsADirectory),
            NodeContent::Symlink(_) => Err(VfsError::NotFound),
        }
    }

    /// Numéro et contenu d'un fichier lu par le système, liens suivis ; `None` s'il est absent ou n'est pas un fichier.
    /// Le numéro dit si deux chemins désignent le même fichier.
    pub fn read_as_root(&self, path: &str) -> Option<(u64, &str)> {
        let node = self.nodes.get(
            self.find(path, Credentials::shared_root(), FinalLink::Follow)
                .ok()?,
        );
        match node.content() {
            NodeContent::File(file) => Some((node.ino(), file.text())),
            NodeContent::NullDevice => Some((node.ino(), "")),
            NodeContent::Directory(_) | NodeContent::Symlink(_) => None,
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

    /// Chemin d'un nœud existant, sans lien symbolique ni `.` ni `..`.
    pub fn real_path(&self, path: &str, who: &Credentials) -> Result<String, VfsError> {
        let id = self.find(path, who, FinalLink::Follow)?;
        Ok(self.nodes.path_of(id))
    }

    /// Chemin actuel du nœud qui porte le numéro `ino` ; `None` s'il n'existe plus.
    pub fn path_of(&self, ino: u64) -> Option<String> {
        self.nodes.find(ino).map(|id| self.nodes.path_of(id))
    }

    /// Refuse un opérande écrit avec un `/` final (`f/`) s'il existe sans être un dossier. `path` est
    /// l'opérande résolu ; s'il est introuvable, l'erreur viendra de l'opération elle-même.
    pub fn check_trailing_slash(
        &self,
        operand: &str,
        path: &str,
        who: &Credentials,
    ) -> Result<(), VfsError> {
        if !operand.ends_with('/') || path == "/" {
            return Ok(());
        }
        match self.stat(path, who) {
            Ok(info) if info.kind() != NodeKind::Directory => Err(VfsError::NotADirectory),
            _ => Ok(()),
        }
    }

    /// Place occupée, en caractères : contenu des fichiers et cibles des liens.
    pub fn used_space(&self) -> u64 {
        self.used
    }

    /// Nombre de fichiers, de dossiers et de liens, racine non comptée.
    pub fn node_count(&self) -> u64 {
        self.nodes.count()
    }

    /// Composants de chemin parcourus depuis la création du disque, liens suivis compris : un chemin profond
    /// coûte à chaque accès. L'écart entre deux lectures de ce compteur mesure le travail fait entre elles.
    pub fn steps(&self) -> u64 {
        self.steps.get()
    }

    pub(crate) fn count_steps(&self, steps: u64) {
        self.steps.set(self.steps.get() + steps);
    }

    /// Oublie les composants parcourus depuis que leur compte était `start`.
    pub(crate) fn forget_steps_since(&self, start: u64) {
        self.steps.set(start);
    }

    /// Nœud désigné par un chemin, sans contrôle de droits ni lien final suivi.
    pub(super) fn find_as_root(&self, path: &str) -> Result<NodeId, VfsError> {
        self.find(path, Credentials::shared_root(), FinalLink::Keep)
    }
}
