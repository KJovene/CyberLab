//! Règles de texte communes aux commandes, aux services et aux missions : celles du moteur TypeScript.

use std::str::FromStr;

/// Caractère blanc au sens de JavaScript : U+FEFF en est un, U+0085 n'en est pas un.
pub fn is_white_space(character: char) -> bool {
    match character {
        '\u{feff}' => true,
        '\u{85}' => false,
        _ => character.is_whitespace(),
    }
}

/// Texte sans les blancs qui l'entourent.
pub fn trim(text: &str) -> &str {
    text.trim_matches(is_white_space)
}

/// Texte sans les blancs qui le terminent.
pub fn trim_end(text: &str) -> &str {
    text.trim_end_matches(is_white_space)
}

/// Vrai pour un texte vide ou fait de blancs seulement.
pub fn is_blank(text: &str) -> bool {
    text.chars().all(is_white_space)
}

/// Vrai pour un texte fait de chiffres seulement, un au moins.
pub fn is_number(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())
}

/// Nombre écrit en chiffres seulement, sans signe ; `None` s'il ne tient pas dans `T`.
pub fn parse_digits<T: FromStr>(text: &str) -> Option<T> {
    is_number(text).then(|| text.parse().ok()).flatten()
}

/// Début de `text`, s'il a plus de `length` caractères.
pub(crate) fn cut(text: &str, length: u64) -> Option<&str> {
    // Un texte court n'a pas à être parcouru.
    if text.len() as u64 <= length {
        return None;
    }
    let (end, _) = text.char_indices().nth(usize::try_from(length).ok()?)?;
    Some(&text[..end])
}

/// Longueur en unités UTF-16, celle que mesure JavaScript : un emoji en compte deux.
pub fn utf16_length(text: &str) -> usize {
    text.encode_utf16().count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn les_blancs_sont_ceux_de_javascript() {
        for blank in [
            '\t', '\u{b}', ' ', '\u{a0}', '\u{2028}', '\u{3000}', '\u{feff}',
        ] {
            assert!(is_white_space(blank), "{blank:?}");
        }
        for other in ['\u{85}', '\u{180e}', '\u{200b}', 'a', 'é'] {
            assert!(!is_white_space(other), "{other:?}");
        }
    }

    #[test]
    fn retire_les_blancs_du_bord_seulement() {
        assert_eq!(trim("\u{feff} a b\n"), "a b");
        assert_eq!(trim("\u{85}a"), "\u{85}a");
        assert_eq!(trim_end(" a \t"), " a");
        assert!(is_blank("\u{a0}\u{2003}") && is_blank("") && !is_blank(" x "));
    }

    #[test]
    fn un_nombre_n_a_que_des_chiffres() {
        assert_eq!(parse_digits::<u16>("0080"), Some(80));
        for invalid in ["", "+80", "-1", "8 ", "٣", "65536"] {
            assert_eq!(parse_digits::<u16>(invalid), None, "{invalid}");
        }
    }
}
