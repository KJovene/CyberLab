/// Longueur maximale d'un chemin de la bibliothèque de scripts.
const MAX_LENGTH: usize = 120;

/// Langage d'un fichier de la bibliothèque, d'après son extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PathLanguage {
    Python,
    JavaScript,
    Bash,
}

/// Langage d'un chemin valable, relatif à `~/scripts` et qui ne peut pas en sortir ; `None` pour tout autre chemin.
pub(super) fn language_of(path: &str) -> Option<PathLanguage> {
    let is_allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"_.-/".contains(&byte);
    let is_plain = path.len() <= MAX_LENGTH
        && path.bytes().all(is_allowed)
        && !path.contains("..")
        && path.split('/').all(|part| !part.is_empty() && part != ".");
    if !is_plain {
        return None;
    }
    let name = path.rsplit('/').next()?;
    match name.rsplit_once('.')? {
        ("", _) => None,
        (_, "py") => Some(PathLanguage::Python),
        (_, "js") => Some(PathLanguage::JavaScript),
        (_, "sh") => Some(PathLanguage::Bash),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn l_extension_donne_le_langage() {
        assert_eq!(language_of("scan.py"), Some(PathLanguage::Python));
        assert_eq!(language_of("exemples/a.js"), Some(PathLanguage::JavaScript));
        assert_eq!(
            language_of("outils/v2.1/a-b_c.sh"),
            Some(PathLanguage::Bash)
        );
        let longest = format!("{}.sh", "a".repeat(117));
        assert_eq!(language_of(&longest), Some(PathLanguage::Bash));
    }

    #[test]
    fn un_chemin_qui_sort_du_dossier_ou_mal_forme_est_refuse() {
        for path in [
            "",
            "x",
            ".sh",
            "a/.sh",
            "x.txt",
            "x.PY",
            "/x.py",
            "../x.py",
            "a/../b.py",
            "a..py",
            "./a.py",
            "a/./b.py",
            "a//b.sh",
            "a/",
            "a b.py",
            "é.py",
        ] {
            assert_eq!(language_of(path), None, "{path}");
        }
        assert_eq!(language_of(&format!("{}.sh", "a".repeat(118))), None);
    }
}
