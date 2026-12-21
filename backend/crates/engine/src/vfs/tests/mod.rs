use std::ops::ControlFlow;

use super::arena::MAX_NODES;
use super::write::{MAX_FILE_SIZE, MAX_TOTAL_SIZE};
use super::*;

mod access;
mod attributes;
mod contents;
mod creation;
mod ownership;
mod removal;
mod resolve;
mod symbolic_links;
mod write_state;

const HOME: &str = "/home/recrue";
const CREATED_MS: i64 = 1_796_904_000_000;
/// Une heure après la création du disque.
const LATER_MS: i64 = CREATED_MS + 3_600_000;

fn alice() -> Credentials {
    Credentials::new("alice", 1001, 1001, vec![1001])
}

fn bob() -> Credentials {
    Credentials::new("bob", 1002, 1002, vec![1002, 50])
}

fn root() -> Credentials {
    Credentials::root()
}

/// Opérations courtes : au nom du monde à la création du disque, ou de quelqu'un une heure plus tard.
trait Shortcuts {
    fn make_all(&mut self, path: &str) -> Result<(), VfsError>;
    fn put(&mut self, path: &str, content: &str) -> Result<(), VfsError>;
    fn link(&mut self, target: &str, path: &str) -> Result<(), VfsError>;
    fn put_as(&mut self, path: &str, content: &str, who: &Credentials) -> Result<(), VfsError>;
    fn append_as(&mut self, path: &str, content: &str, who: &Credentials) -> Result<(), VfsError>;
    fn make_as(&mut self, path: &str, who: &Credentials) -> Result<(), VfsError>;
    fn info(&self, path: &str) -> NodeInfo;
    /// Chemins d'un nœud et de tout ce qu'il contient.
    fn paths_in(&self, path: &str) -> Result<Vec<String>, VfsError>;
}

impl Shortcuts for Vfs {
    fn make_all(&mut self, path: &str) -> Result<(), VfsError> {
        self.create_directories(path, DIRECTORY_MODE, DIRECTORY_MODE, &world())
    }

    fn put(&mut self, path: &str, content: &str) -> Result<(), VfsError> {
        self.write(path, content, WriteMode::Replace, FILE_MODE, &world())
    }

    fn link(&mut self, target: &str, path: &str) -> Result<(), VfsError> {
        self.symlink(target, path, &world())
    }

    fn put_as(&mut self, path: &str, content: &str, who: &Credentials) -> Result<(), VfsError> {
        self.write(path, content, WriteMode::Replace, FILE_MODE, &later(who))
    }

    fn append_as(&mut self, path: &str, content: &str, who: &Credentials) -> Result<(), VfsError> {
        self.write(path, content, WriteMode::Append, FILE_MODE, &later(who))
    }

    fn make_as(&mut self, path: &str, who: &Credentials) -> Result<(), VfsError> {
        self.create_directory(path, DIRECTORY_MODE, &later(who))
    }

    fn info(&self, path: &str) -> NodeInfo {
        self.lstat(path, &root()).unwrap()
    }

    fn paths_in(&self, path: &str) -> Result<Vec<String>, VfsError> {
        let mut paths = Vec::new();
        let _ = self.visit_tree(path, |entry| {
            paths.push(entry.real_path());
            ControlFlow::<()>::Continue(())
        })?;
        Ok(paths)
    }
}

fn world() -> Author<'static> {
    Author::world(CREATED_MS)
}

fn later(who: &Credentials) -> Author<'_> {
    Author::new(who, LATER_MS)
}

fn vfs_with(files: &[(&str, &str)]) -> Vfs {
    let mut vfs = Vfs::new(CREATED_MS);
    for (path, content) in files {
        let (directory, _) = path.rsplit_once('/').unwrap();
        vfs.make_all(directory).unwrap();
        vfs.put(path, content).unwrap();
    }
    vfs
}

/// Un dossier personnel fermé aux autres, avec un fichier secret.
fn vfs_with_private_home() -> Vfs {
    let mut vfs = vfs_with(&[("/srv/a.txt", "abc"), ("/home/alice/secret", "s")]);
    vfs.assign_tree("/home/alice", 1001, 1001).unwrap();
    let private = |mode| Permissions::new(1001, 1001, mode);
    vfs.set_permissions("/home/alice", private(0o700)).unwrap();
    vfs.set_permissions("/home/alice/secret", private(0o600))
        .unwrap();
    vfs
}
