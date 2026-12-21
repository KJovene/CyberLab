//! Création de nœuds et écriture de fichiers.

use super::arena::NodeArena;
use super::content::{Directory, FileContent};
use super::node::NodeContent;
use super::walk::Location;
use super::{Author, FinalLink, Permissions, Vfs, VfsError, path};

/// Taille maximale d'un fichier, en caractères Unicode (le moteur TypeScript compte en unités UTF-16).
pub(super) const MAX_FILE_SIZE: u64 = 256 * 1024;
/// Place d'une machine, en caractères : contenu des fichiers et cibles des liens.
pub(super) const MAX_TOTAL_SIZE: u64 = 4 * 1024 * 1024;

/// Droits d'un dossier créé sans `umask` particulier.
pub const DIRECTORY_MODE: u32 = 0o755;
/// Droits d'un fichier créé sans `umask` particulier.
pub const FILE_MODE: u32 = 0o644;
const LINK_MODE: u32 = 0o777;

/// Ce que devient le contenu d'un fichier déjà là.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteMode {
    /// `>`
    Replace,
    /// `>>`
    Append,
}

impl Vfs {
    /// Écrit un fichier, liens suivis. S'il n'existe pas, il est créé avec les droits `mode` (umask déjà retiré) ;
    /// sinon il garde les siens. `/dev/null` accepte tout et ne garde rien.
    pub fn write(
        &mut self,
        path: &str,
        content: &str,
        write_mode: WriteMode,
        mode: u32,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        let location = self.locate(path, author.who(), FinalLink::Follow)?;
        let Some(id) = location.node else {
            let content = NodeContent::File(FileContent::new(content));
            return self.create(location, content, mode, author);
        };
        let node = self.nodes.get(id);
        let is_writable = node.permissions().writable_by(author.who());
        let previous = match node.content() {
            NodeContent::Directory(_) | NodeContent::Symlink(_) => {
                return Err(VfsError::IsADirectory);
            }
            _ if !is_writable => return Err(VfsError::PermissionDenied),
            NodeContent::NullDevice => return Ok(()),
            NodeContent::File(file) => file.characters(),
        };
        let content = FileContent::new(content);
        let changes = write_mode == WriteMode::Replace || content.characters() > 0;
        let size = match write_mode {
            WriteMode::Replace => content.characters(),
            WriteMode::Append => previous + content.characters(),
        };
        self.used = self.space_after(previous, size)?;
        let node = self.nodes.get_mut(id);
        if let NodeContent::File(file) = node.content_mut() {
            match write_mode {
                WriteMode::Replace => file.replace(content),
                WriteMode::Append => file.append(&content),
            }
        }
        if changes {
            node.set_mtime_ms(author.now_ms());
        }
        Ok(())
    }

    /// Met la date d'un nœud à maintenant, liens suivis, ou crée un fichier vide avec les droits `mode`. Vrai si le
    /// fichier a été créé.
    pub fn touch(&mut self, path: &str, mode: u32, author: &Author<'_>) -> Result<bool, VfsError> {
        let location = self.locate(path, author.who(), FinalLink::Follow)?;
        let Some(id) = location.node else {
            self.write(path, "", WriteMode::Replace, mode, author)?;
            return Ok(true);
        };
        // La racine se refuse comme à l'écriture, même à root : le moteur TypeScript fait ainsi.
        if id == NodeArena::ROOT {
            return Err(VfsError::IsADirectory);
        }
        let node = self.nodes.get_mut(id);
        let who = author.who();
        if !node.is_controlled_by(who) && !node.permissions().writable_by(who) {
            return Err(VfsError::PermissionDenied);
        }
        node.set_mtime_ms(author.now_ms());
        Ok(false)
    }

    /// Crée un seul dossier (`mkdir`) : celui qui le contient doit exister.
    pub fn create_directory(
        &mut self,
        path: &str,
        mode: u32,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        let location = self.locate(path, author.who(), FinalLink::Keep)?;
        self.create(
            location,
            NodeContent::Directory(Directory::default()),
            mode,
            author,
        )
    }

    /// Crée les dossiers manquants d'un chemin (`mkdir -p`) : le dernier avec les droits `mode`, ceux qui y mènent
    /// avec `parent_mode`.
    pub fn create_directories(
        &mut self,
        path: &str,
        mode: u32,
        parent_mode: u32,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        let mut walked = String::new();
        let mut names = path::components(path).peekable();
        while let Some(name) = names.next() {
            walked.push('/');
            walked.push_str(name);
            let is_last = names.peek().is_none();
            match self.find(&walked, author.who(), FinalLink::Follow) {
                Ok(id) if self.nodes.get(id).is_directory() => {}
                Ok(_) if is_last => return Err(VfsError::AlreadyExists),
                Ok(_) => return Err(VfsError::NotADirectory),
                // Un lien cassé est introuvable, mais son nom est pris : `create_directory` le refuse.
                Err(VfsError::NotFound) => {
                    let mode = if is_last { mode } else { parent_mode };
                    self.create_directory(&walked, mode, author)?;
                }
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    /// Crée à `path` un lien symbolique vers `target`.
    pub fn symlink(
        &mut self,
        target: &str,
        path: &str,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        path::check_path_length(target)?;
        let location = self.locate(path, author.who(), FinalLink::Keep)?;
        let content = NodeContent::Symlink(target.to_owned());
        self.create(location, content, LINK_MODE, author)
    }

    /// Crée un nœud à un endroit libre, si l'auteur peut écrire dans le dossier et s'il reste de la place.
    fn create(
        &mut self,
        location: Location,
        content: NodeContent,
        mode: u32,
        author: &Author<'_>,
    ) -> Result<(), VfsError> {
        if location.node.is_some() {
            return Err(VfsError::AlreadyExists);
        }
        let directory = self.nodes.get(location.parent).permissions();
        if !directory.writable_by(author.who()) {
            return Err(VfsError::PermissionDenied);
        }
        let used = self.space_after(0, content.characters())?;
        let (owner, group) = author.owner_in(directory);
        let permissions = match content {
            NodeContent::Symlink(_) => Permissions::new(owner, group, mode),
            _ => {
                let is_directory = matches!(content, NodeContent::Directory(_));
                directory.for_child(owner, group, mode, is_directory)
            }
        };
        let created = self.nodes.create_child(
            location.parent,
            location.name,
            permissions,
            author.now_ms(),
            content,
        );
        created.ok_or(VfsError::NoSpaceLeft)?;
        self.used = used;
        Ok(())
    }

    /// Place occupée une fois `previous` caractères remplacés par les `size` d'un fichier ou d'un lien.
    fn space_after(&self, previous: u64, size: u64) -> Result<u64, VfsError> {
        let used = self.used - previous + size;
        if size > MAX_FILE_SIZE || used > MAX_TOTAL_SIZE {
            return Err(VfsError::NoSpaceLeft);
        }
        Ok(used)
    }
}
