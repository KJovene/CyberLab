use thiserror::Error;

use crate::vfs::VfsError;

/// Monde décrit par une mission mais impossible à construire.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum WorldError {
    #[error("{hostname} : {path} : {source}")]
    Disk {
        hostname: String,
        path: String,
        source: VfsError,
    },
    #[error("{hostname} : deux services sur le port {port}")]
    DuplicatePort { hostname: String, port: u16 },
}
