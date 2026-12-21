use thiserror::Error;

/// Refus du système de fichiers, comme ceux du noyau Linux.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("{}", self.message())]
pub enum VfsError {
    /// `ENOENT`
    NotFound,
    /// `EISDIR`
    IsADirectory,
    /// `ENOTDIR`
    NotADirectory,
    /// `EEXIST`
    AlreadyExists,
    /// `ENOSPC`
    NoSpaceLeft,
    /// `EACCES`
    PermissionDenied,
    /// `ELOOP`
    TooManyLinks,
    /// `ENAMETOOLONG`
    NameTooLong,
}

impl VfsError {
    /// Texte affiché par les outils GNU (`strerror`).
    pub fn message(self) -> &'static str {
        match self {
            Self::NotFound => "No such file or directory",
            Self::IsADirectory => "Is a directory",
            Self::NotADirectory => "Not a directory",
            Self::AlreadyExists => "File exists",
            Self::NoSpaceLeft => "No space left on device",
            Self::PermissionDenied => "Permission denied",
            Self::TooManyLinks => "Too many levels of symbolic links",
            Self::NameTooLong => "File name too long",
        }
    }
}
