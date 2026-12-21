//! Système de fichiers simulé d'une machine : chemins, liens symboliques et droits Unix.

mod arena;
mod error;
mod filesystem;
mod node;
mod path;
mod permissions;
#[cfg(test)]
mod tests;
mod walk;

pub use error::VfsError;
pub use filesystem::Vfs;
pub use node::{NodeInfo, NodeKind};
pub use permissions::{Credentials, Permissions};
