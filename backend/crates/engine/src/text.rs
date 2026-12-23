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

/// Lignes d'un texte qui ne sont pas vides, avec leur numéro. Les lignes vides sont sautées d'un coup.
pub struct WrittenLines<'t> {
    /// Ce qui suit le dernier retour à la ligne lu ; `None` quand il n'y en a plus.
    rest: Option<&'t str>,
    number: u64,
}

impl<'t> WrittenLines<'t> {
    pub fn of(text: &'t str) -> Self {
        Self {
            rest: Some(text),
            number: 0,
        }
    }

    /// Ligne suivante, même vide.
    pub fn next_line(&mut self) -> Option<&'t str> {
        let rest = self.rest?;
        // Octet par octet : pour des lignes courtes, `split_once` est plus lent.
        let (line, rest) = match rest.bytes().position(|byte| byte == b'\n') {
            Some(end) => (&rest[..end], Some(&rest[end + 1..])),
            None => (rest, None),
        };
        self.rest = rest;
        self.number += 1;
        Some(line)
    }
}

impl<'t> Iterator for WrittenLines<'t> {
    type Item = (u64, &'t str);

    fn next(&mut self) -> Option<Self::Item> {
        let rest = self.rest?;
        let written = rest.trim_start_matches('\n');
        self.number += (rest.len() - written.len()) as u64;
        self.rest = (!written.is_empty()).then_some(written);
        let line = self.next_line()?;
        Some((self.number, line))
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

/// Texte sans les retours à la ligne qui le terminent.
pub(crate) fn without_final_newlines(text: &str) -> &str {
    let last = text.bytes().rposition(|byte| byte != b'\n');
    &text[..last.map_or(0, |last| last + 1)]
}

/// Nombre sans les zéros qui le commencent ; vide s'il n'y a rien d'autre.
pub(crate) fn without_leading_zeros(digits: &str) -> &str {
    let start = digits.bytes().position(|byte| byte != b'0');
    &digits[start.unwrap_or(digits.len())..]
}

/// Début de `text`, s'il a plus de `length` caractères.
pub(crate) fn cut(text: &str, length: u64) -> Option<&str> {
    // Un texte court n'a pas à être parcouru.
    if text.len() as u64 <= length {
        return None;
    }
    let mut left = length;
    let mut rest = text;
    // Compter les caractères d'un bloc est bien plus rapide que de les passer un à un ; il n'en a jamais plus que d'octets.
    while left >= BLOCK as u64 && rest.len() > BLOCK {
        let (block, after) = rest.split_at(rest.floor_char_boundary(BLOCK));
        left -= block.chars().count() as u64;
        rest = after;
    }
    let (end, _) = rest.char_indices().nth(usize::try_from(left).ok()?)?;
    Some(&text[..text.len() - rest.len() + end])
}

/// Octets que [`cut`] lit d'un coup.
const BLOCK: usize = 4096;

/// Longueur en unités UTF-16, celle que mesure JavaScript : un emoji en compte deux.
pub fn utf16_length(text: &str) -> usize {
    text.encode_utf16().count()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tous les textes de sept caractères au plus faits de « a », « b » et de retours à la ligne.
    #[test]
    fn les_lignes_ecrites_sont_celles_d_un_decoupage_sans_les_vides() {
        let mut texts = vec![String::new()];
        for length in 0..7 {
            let longest: Vec<String> = texts
                .iter()
                .filter(|t| t.len() == length)
                .cloned()
                .collect();
            texts.extend(
                longest
                    .iter()
                    .flat_map(|t| ["a", "b", "\n"].map(|c| format!("{t}{c}"))),
            );
        }
        for text in &texts {
            let all = (1..).zip(text.split('\n'));
            let expected: Vec<(u64, &str)> = all.filter(|(_, line)| !line.is_empty()).collect();
            assert_eq!(
                WrittenLines::of(text).collect::<Vec<_>>(),
                expected,
                "{text:?}"
            );
        }
        let mut lines = WrittenLines::of("a\n\nb");
        assert_eq!(lines.next(), Some((1, "a")));
        assert_eq!(
            [lines.next_line(), lines.next_line(), lines.next_line()],
            [Some(""), Some("b"), None]
        );
    }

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

    /// Couper un texte bloc par bloc donne la même chose que caractère par caractère, à cheval sur deux blocs aussi.
    #[test]
    fn un_long_texte_est_coupe_au_caractere_pres() {
        let text = "aé€🙂".repeat(BLOCK);
        let characters = 4 * BLOCK as u64;
        for length in (0..characters + 2)
            .step_by(997)
            .chain([characters - 1, characters])
        {
            let expected: String = text.chars().take(length as usize).collect();
            let expected = (length < characters).then_some(expected);
            assert_eq!(cut(&text, length), expected.as_deref(), "{length}");
        }
    }
}
