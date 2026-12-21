//! Suppression et déplacement de nœuds.

use super::arena::NodeId;
use super::walk::Location;
use super::{Author, Credentials, FinalLink, Vfs, VfsError, path};

impl Vfs {
    /// Supprime un fichier ou un lien, jamais un dossier.
    pub fn remove(&mut self, path: &str, author: &Author<'_>) -> Result<(), VfsError> {
        let location = self.locate(path, author.who(), FinalLink::Keep)?;
        let id = location.node.ok_or(VfsError::NotFound)?;
        if self.nodes.get(id).is_directory() {
            return Err(VfsError::IsADirectory);
        }
        self.check_removable(id, author.who())?;
        self.delete(id, author);
        Ok(())
    }

    /// Supprime un dossier vide (`rmdir`).
    pub fn remove_directory(&mut self, path: &str, author: &Author<'_>) -> Result<(), VfsError> {
        let location = self.locate_named(path, author.who())?;
        let id = location.node.ok_or(VfsError::NotFound)?;
        if !self.nodes.get(id).is_directory() {
            return Err(VfsError::NotADirectory);
        }
        self.check_removable(id, author.who())?;
        self.check_empty(id)?;
        self.delete(id, author);
        Ok(())
    }

    /// Renomme ou déplace un nœud (`rename(2)`), sans suivre un lien final. Il peut remplacer un nœud de même sorte :
    /// un fichier par un fichier, un dossier vide par un dossier.
    pub fn rename(&mut self, from: &str, to: &str, author: &Author<'_>) -> Result<(), VfsError> {
        if [from, to]
            .iter()
            .any(|path| path::components(path).next().is_none())
        {
            return Err(VfsError::Busy);
        }
        let who = author.who();
        let source = self.locate_named(from, who)?;
        let source = source.node.ok_or(VfsError::NotFound)?;
        let target = self.locate_named(to, who)?;
        if self.nodes.is_inside(target.parent, source) {
            return Err(VfsError::InvalidArgument);
        }
        if target.node == Some(source) {
            return Ok(());
        }
        self.check_move(source, &target, who)?;
        if let Some(replaced) = target.node {
            self.delete(replaced, author);
        }
        self.nodes
            .relocate(source, target.parent, target.name, author.now_ms());
        Ok(())
    }

    /// Vérifie que `who` peut mettre le nœud `source` à l'endroit `target`, à la place de celui qui s'y trouve.
    fn check_move(
        &self,
        source: NodeId,
        target: &Location,
        who: &Credentials,
    ) -> Result<(), VfsError> {
        let node = self.nodes.get(source);
        if let Some(replaced) = target.node {
            match (node.is_directory(), self.nodes.get(replaced).is_directory()) {
                (true, false) => return Err(VfsError::NotADirectory),
                (false, true) => return Err(VfsError::IsADirectory),
                _ => {}
            }
        }
        self.check_removable(source, who)?;
        let directory = self.nodes.get(target.parent).permissions();
        if !directory.writable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        if let Some(replaced) = target.node {
            self.check_removable(replaced, who)?;
            self.check_empty(replaced)?;
        }
        // Le `..` d'un dossier qui change de place change aussi : il faut pouvoir l'écrire.
        let moves_directory = node.is_directory() && node.parent() != target.parent;
        if moves_directory && !node.permissions().writable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        Ok(())
    }

    /// Droit de retirer un nœud de son dossier : pouvoir écrire dans ce dossier et, s'il est « sticky » (`/tmp`),
    /// être propriétaire de l'un des deux.
    fn check_removable(&self, id: NodeId, who: &Credentials) -> Result<(), VfsError> {
        let node = self.nodes.get(id);
        let directory = self.nodes.get(node.parent());
        if !directory.permissions().writable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        let owns_one = directory.is_controlled_by(who) || node.is_controlled_by(who);
        if directory.permissions().is_sticky() && !owns_one {
            return Err(VfsError::NotPermitted);
        }
        Ok(())
    }

    /// Refuse un dossier qui contient encore quelque chose.
    fn check_empty(&self, id: NodeId) -> Result<(), VfsError> {
        match self.nodes.get(id).children() {
            Some(children) if !children.is_empty() => Err(VfsError::DirectoryNotEmpty),
            _ => Ok(()),
        }
    }

    /// Supprime un nœud qui ne contient rien et rend sa place.
    fn delete(&mut self, id: NodeId, author: &Author<'_>) {
        self.used -= self.nodes.get(id).content().characters();
        self.nodes.remove(id, author.now_ms());
    }
}
