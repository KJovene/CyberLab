use super::VfsError;

/// Taille maximale d'un chemin ou de la cible d'un lien, en octets (`PATH_MAX` de Linux, zéro final compris).
const PATH_MAX: usize = 4096;
/// Taille maximale d'un nom, en octets (`NAME_MAX` de Linux).
const NAME_MAX: usize = 255;

/// Composants d'un chemin, sans les `/` répétés.
pub(super) fn components(path: &str) -> impl DoubleEndedIterator<Item = &str> {
    path.split('/').filter(|name| !name.is_empty())
}

/// Chemin absolu et simplifié (`.`, `..`, `~`) d'un chemin écrit depuis le dossier `cwd`. `home` peut être vide :
/// `~` désigne alors le dossier `cwd`.
pub(super) fn resolve(cwd: &str, path: &str, home: &str) -> String {
    let (home, rest) = match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => (home, rest),
        _ => ("", path),
    };
    let written = if home.is_empty() { rest } else { home };
    let start = if written.starts_with('/') { "" } else { cwd };
    let mut resolved = String::with_capacity(start.len() + home.len() + rest.len() + 1);
    for name in [start, home, rest].into_iter().flat_map(components) {
        match name {
            "." => {}
            ".." => resolved.truncate(resolved.rfind('/').unwrap_or(0)),
            _ => {
                resolved.push('/');
                resolved.push_str(name);
            }
        }
    }
    if resolved.is_empty() {
        resolved.push('/');
    }
    resolved
}

pub(super) fn check_path_length(path: &str) -> Result<(), VfsError> {
    if path.len() >= PATH_MAX {
        return Err(VfsError::NameTooLong);
    }
    Ok(())
}

pub(super) fn check_name_length(name: &str) -> Result<(), VfsError> {
    if name.len() > NAME_MAX {
        return Err(VfsError::NameTooLong);
    }
    Ok(())
}
