use std::iter;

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
    for name in [start, home, rest].into_iter().flat_map(names) {
        match name {
            "." => {}
            ".." => resolved.truncate(last_slash(&resolved)),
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

/// Noms d'un chemin, du premier au dernier, sans les `/` répétés.
pub(crate) fn names(path: &str) -> impl Iterator<Item = &str> {
    let bytes = path.as_bytes();
    let mut start = 0;
    iter::from_fn(move || {
        while bytes.get(start) == Some(&b'/') {
            start += 1;
        }
        let end = end_of_name(path, start);
        let name = path.get(start..end)?;
        start = end + 1;
        (!name.is_empty()).then_some(name)
    })
}

/// Fin du nom qui commence à `start`. Un nom est souvent court : son début est lu octet par octet, plus vite que par une
/// recherche.
#[inline(always)]
fn end_of_name(path: &str, start: usize) -> usize {
    const SHORT_NAME: usize = 16;
    let bytes = path.as_bytes();
    for end in start..start + SHORT_NAME {
        if bytes.get(end).is_none_or(|byte| *byte == b'/') {
            return end;
        }
    }
    let far = path.get(start..).and_then(|rest| rest.find('/'));
    far.map_or(path.len(), |length| start + length)
}

/// Place du dernier `/`, ou zéro.
fn last_slash(path: &str) -> usize {
    let slash = path.as_bytes().iter().rposition(|byte| *byte == b'/');
    slash.unwrap_or(0)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_chemin_se_decoupe_a_chaque_barre() {
        let long = format!("{}/é/{}", "a".repeat(16), "b".repeat(40));
        for path in ["", "/", "//", "a", "a/b", "/a//b/", "é/ü", long.as_str()] {
            let expected: Vec<&str> = components(path).collect();
            assert_eq!(names(path).collect::<Vec<_>>(), expected, "{path}");
        }
    }

    #[test]
    fn un_chemin_se_simplifie_depuis_le_dossier_ou_l_accueil() {
        for (path, home, expected) in [
            ("b/./c//../d", "/h", "/w/x/b/d"),
            ("../../../..", "/h", "/"),
            ("/a/../../b", "/h", "/b"),
            ("~/b", "/h", "/h/b"),
            ("~", "h", "/w/x/h"),
            ("~/b", "", "/b"),
            ("~b", "/h", "/w/x/~b"),
            ("", "/h", "/w/x"),
        ] {
            assert_eq!(resolve("/w/x", path, home), expected, "{path} {home}");
        }
    }
}
