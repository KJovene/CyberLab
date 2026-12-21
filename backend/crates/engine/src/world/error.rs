use thiserror::Error;

use crate::vfs::VfsError;

/// Monde décrit par une mission mais impossible à construire.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{hostname} : {path} : {source}")]
pub struct WorldError {
    hostname: String,
    path: String,
    source: VfsError,
}

impl WorldError {
    pub(super) fn new(hostname: &str, path: &str, source: VfsError) -> Self {
        Self {
            hostname: hostname.to_owned(),
            path: path.to_owned(),
            source,
        }
    }
}
