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
    let mut full = match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{home}{rest}"),
        _ => path.to_owned(),
    };
    if !full.starts_with('/') {
        full = format!("{cwd}/{full}");
    }
    let mut names = Vec::new();
    for name in components(&full) {
        match name {
            "." => {}
            ".." => {
                names.pop();
            }
            _ => names.push(name),
        }
    }
    format!("/{}", names.join("/"))
}

/// Chemin d'un nœud contenu dans le dossier `directory`.
pub(super) fn join(directory: &str, name: &str) -> String {
    let separator = if directory.ends_with('/') { "" } else { "/" };
    format!("{directory}{separator}{name}")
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
