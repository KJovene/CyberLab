use super::VfsError;
use crate::limits::cost;
use crate::text::{byte_position, last_byte_position};

/// Taille maximale d'un chemin ou de la cible d'un lien, en octets (`PATH_MAX` de Linux, zéro final compris).
const PATH_MAX: usize = 4096;
/// Taille maximale d'un nom, en octets (`NAME_MAX` de Linux).
const NAME_MAX: usize = 255;

/// Travail de garder un nom, puis de passer `.` ou `..`, en dixièmes de caractère comme les suivants.
const NAME_TENTHS: u64 = 14;
const DOTS_TENTHS: u64 = 7;

/// Composants d'un chemin, sans les `/` répétés.
pub(super) fn components(path: &str) -> impl DoubleEndedIterator<Item = &str> {
    path.split('/').filter(|name| !name.is_empty())
}

/// Chemin absolu et simplifié (`.`, `..`, `~`) d'un chemin écrit depuis le dossier `cwd`. `home` peut être vide :
/// `~` désigne alors le dossier `cwd`. Ajoute à `work` le travail fait, en caractères.
pub(super) fn resolve(cwd: &str, path: &str, home: &str, work: &mut u64) -> String {
    let (home, rest) = match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => (home, rest),
        _ => ("", path),
    };
    let written = if home.is_empty() { rest } else { home };
    let start = if written.starts_with('/') { "" } else { cwd };
    let mut resolved = String::with_capacity(start.len() + home.len() + rest.len() + 1);
    let (mut tenths, mut removed) = (0, 0);
    // Le dernier nom attend : un `..` qui le suit l'annule sans le recopier.
    let mut last = None;
    for part in [start, home, rest] {
        let mut names = Names::of(part);
        for name in &mut names {
            match name.as_bytes() {
                b"." => tenths += DOTS_TENTHS,
                b".." => {
                    tenths += DOTS_TENTHS;
                    if last.take().is_none() && !resolved.is_empty() {
                        let end = last_byte_position(resolved.as_bytes(), b'/').unwrap_or(0);
                        removed += resolved.len() - end;
                        resolved.truncate(end);
                    }
                }
                _ => {
                    push_name(&mut resolved, last.replace(name));
                    tenths += NAME_TENTHS;
                }
            }
        }
        *work += names.work();
    }
    push_name(&mut resolved, last);
    *work += tenths / 10 + cost::scanned(removed) + cost::measured(resolved.len());
    if resolved.is_empty() {
        resolved.push('/');
    }
    resolved
}

fn push_name(path: &mut String, name: Option<&str>) {
    if let Some(name) = name {
        path.push('/');
        path.push_str(name);
    }
}

/// Noms d'un chemin, du premier au dernier, sans les `/` répétés.
pub(crate) struct Names<'p> {
    path: &'p str,
    /// Où le nom suivant est cherché.
    position: usize,
    /// `/` répétés.
    repeated: usize,
}

impl<'p> Names<'p> {
    pub(crate) fn of(path: &'p str) -> Self {
        Self {
            path,
            position: 0,
            repeated: 0,
        }
    }

    /// Travail d'avoir cherché les noms déjà donnés, en caractères.
    pub(crate) fn work(&self) -> u64 {
        let read = self.position.min(self.path.len());
        cost::measured(read) + self.repeated as u64 / 8
    }
}

impl<'p> Iterator for Names<'p> {
    type Item = &'p str;

    #[inline(always)]
    fn next(&mut self) -> Option<&'p str> {
        let bytes = self.path.as_bytes();
        let mut start = self.position;
        while bytes.get(start) == Some(&b'/') {
            start += 1;
        }
        self.repeated += start - self.position;
        let end = start + byte_position(bytes.get(start..)?, b'/');
        self.position = end + 1;
        let name = self.path.get(start..end)?;
        (!name.is_empty()).then_some(name)
    }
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
            assert_eq!(Names::of(path).collect::<Vec<_>>(), expected, "{path}");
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
            let resolved = resolve("/w/x", path, home, &mut 0);
            assert_eq!(resolved, expected, "{path} {home}");
        }
    }
}
