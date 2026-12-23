//! Système de fichiers simulé d'une machine : chemins, liens symboliques et droits Unix.

mod arena;
mod attributes;
mod author;
mod content;
mod error;
mod filesystem;
mod info;
mod node;
mod path;
mod permissions;
mod removal;
#[cfg(test)]
mod tests;
mod tree;
mod walk;
mod write;
mod write_state;

pub use author::Author;
pub use error::VfsError;
pub use filesystem::Vfs;
pub use info::{Device, NodeInfo, NodeKind};
pub(crate) use path::names as path_names;
pub use permissions::{Credentials, Permissions};
pub use tree::TreeEntry;
pub use walk::FinalLink;
pub use write::{DIRECTORY_MODE, FILE_MODE, WriteMode};
pub(crate) use write_state::OpenedText;
pub use write_state::WriteState;
