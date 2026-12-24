//! Règles de texte communes aux commandes, aux services et aux missions : celles du moteur TypeScript.

use std::cmp::Ordering;
use std::str::FromStr;

/// Caractère blanc au sens de JavaScript : U+FEFF en est un, U+0085 n'en est pas un.
pub fn is_white_space(character: char) -> bool {
    match character {
        '\u{feff}' => true,
        '\u{85}' => false,
        _ => character.is_whitespace(),
    }
}

/// Octets du caractère blanc qui commence `text`, ou zéro : la même règle qu'[`is_white_space`], sans décoder chaque
/// caractère d'un long texte.
pub(crate) fn blank_length(text: &[u8]) -> usize {
    match text {
        [b'\t'..=b'\r' | b' ', ..] => 1,
        [0xc2, 0xa0, ..] => 2,
        [0xe1, 0x9a, 0x80, ..]
        | [0xe2, 0x80, 0x80..=0x8a | 0xa8 | 0xa9 | 0xaf, ..]
        | [0xe2, 0x81, 0x9f, ..]
        | [0xe3, 0x80, 0x80, ..]
        | [0xef, 0xbb, 0xbf, ..] => 3,
        _ => 0,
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
    let start = text.bytes().position(|byte| !is_ascii_blank(byte));
    let text = &text[start.unwrap_or(text.len())..];
    // Le plus souvent, il n'y a rien à retirer.
    let is_plain = |byte: Option<&u8>| matches!(byte, Some(b'!'..=b'~'));
    if is_plain(text.as_bytes().first()) && is_plain(text.as_bytes().last()) {
        return text;
    }
    trim_end(text.trim_start_matches(is_white_space))
}

/// Texte sans les blancs qui le terminent.
pub fn trim_end(text: &str) -> &str {
    let last = text.bytes().rposition(|byte| !is_ascii_blank(byte));
    // Le dernier octet gardé peut finir un blanc plus long.
    let text = &text[..last.map_or(0, |last| last + 1)];
    text.trim_end_matches(is_white_space)
}

/// Vrai pour un texte vide ou fait de blancs seulement.
pub fn is_blank(text: &str) -> bool {
    trim(text).is_empty()
}

/// Blanc d'un seul octet : ils se passent bien plus vite que les autres.
fn is_ascii_blank(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t'..=b'\r')
}

/// Vrai pour un texte fait de chiffres seulement, un au moins.
pub fn is_number(text: &str) -> bool {
    !text.is_empty() && digits_length(text) == text.len()
}

/// Octets du début de `text` qui sont des chiffres.
pub(crate) fn digits_length(text: &str) -> usize {
    // Les huit octets sont entre `0` et `9` : après ce masque ils valent 0 à 9, et 0x76 de plus ne touche pas le bit de
    // poids fort.
    let are_digits = |bytes: u64| {
        let values = bytes ^ each(b'0');
        (values | ((values & each(0x7f)) + each(0x76))) & each(0x80) == 0
    };
    leading(text, are_digits, |byte| byte.is_ascii_digit())
}

/// Vrai pour un texte fait de chiffres de 0 à 7, vide compris.
pub(crate) fn is_octal(text: &str) -> bool {
    let are_octal = |bytes: u64| bytes & each(0xf8) == each(b'0');
    leading(text, are_octal, |byte| matches!(byte, b'0'..=b'7')) == text.len()
}

/// Ordre de deux textes, celui de leurs octets.
pub(crate) fn compare(left: &str, right: &str) -> Ordering {
    let same = common_length(left, right);
    left.as_bytes()[same..].cmp(&right.as_bytes()[same..])
}

/// Octets communs au début de deux textes, comparés huit à la fois : un à un, deux textes démesurés demanderaient cinq
/// fois plus de temps. Les derniers, moins de huit, peuvent être oubliés.
pub(crate) fn common_length(left: &str, right: &str) -> usize {
    let (left, _) = left.as_bytes().as_chunks::<8>();
    let (right, _) = right.as_bytes().as_chunks::<8>();
    let shortest = left.len().min(right.len());
    let mut chunks = left.iter().zip(right);
    let is_different = |(left, right): (&[u8; 8], &[u8; 8])| {
        u64::from_ne_bytes(*left) != u64::from_ne_bytes(*right)
    };
    8 * chunks.position(is_different).unwrap_or(shortest)
}

/// Octets du début de `text` que `is_wanted` accepte, examinés huit à la fois par `are_wanted` : un à un, un nombre
/// démesuré demanderait six fois plus de temps.
fn leading(text: &str, are_wanted: impl Fn(u64) -> bool, is_wanted: impl Fn(u8) -> bool) -> usize {
    let (chunks, _) = text.as_bytes().as_chunks::<8>();
    let mut chunks = chunks.iter();
    let whole = chunks.position(|chunk| !are_wanted(u64::from_ne_bytes(*chunk)));
    let start = 8 * whole.unwrap_or(text.len() / 8);
    let rest = &text.as_bytes()[start..];
    let end = rest.iter().position(|byte| !is_wanted(*byte));
    start + end.unwrap_or(rest.len())
}

/// Octets après lesquels une recherche passe à de plus grands blocs.
const FAR: usize = 64;

/// Octets du début de `bytes` faits de blocs entiers sans `wanted`, lus trente-deux à la fois.
fn far_blocks(bytes: &[u8], wanted: u8) -> usize {
    let (blocks, _) = bytes.as_chunks::<32>();
    let has_wanted = |block: &[u8; 32]| {
        let (words, _) = block.as_chunks::<8>();
        let found = words.iter().map(|word| marks(*word, wanted));
        found.fold(0, |all, marks| all | marks) != 0
    };
    let clear = blocks.iter().position(has_wanted);
    32 * clear.unwrap_or(blocks.len())
}

/// Position du premier octet ASCII `wanted`, ou la fin, cherché huit octets à la fois : dans de courts morceaux, plus vite
/// que les recherches de la bibliothèque.
#[inline]
pub(crate) fn byte_position(bytes: &[u8], wanted: u8) -> usize {
    let mut start = 0;
    while let Some(chunk) = bytes[start..].first_chunk::<8>() {
        let marks = marks(*chunk, wanted);
        if marks != 0 {
            return start + marks.trailing_zeros() as usize / 8;
        }
        start += 8;
        if start == FAR {
            start += far_blocks(&bytes[start..], wanted);
        }
    }
    let last = bytes[start..].iter().position(|byte| *byte == wanted);
    last.map_or(bytes.len(), |last| start + last)
}

/// Position du dernier octet ASCII `wanted`, cherché de la même façon.
pub(crate) fn last_byte_position(bytes: &[u8], wanted: u8) -> Option<usize> {
    let mut end = bytes.len();
    while let Some(chunk) = bytes[..end].last_chunk::<8>() {
        let marks = marks(*chunk, wanted);
        if marks != 0 {
            return Some(end - 1 - marks.leading_zeros() as usize / 8);
        }
        end -= 8;
    }
    bytes[..end].iter().rposition(|byte| *byte == wanted)
}

/// Le bit de poids fort de chaque octet égal à `wanted`, le premier du texte étant celui de poids faible.
pub(crate) fn marks(chunk: [u8; 8], wanted: u8) -> u64 {
    const LOW: u64 = u64::from_le_bytes([0x7f; 8]);
    // Un octet égal à `wanted` devient nul ; ceux-là seuls gardent leur bit de poids fort à zéro.
    let different = u64::from_le_bytes(chunk) ^ u64::from_le_bytes([wanted; 8]);
    !(((different & LOW) + LOW) | different | LOW)
}

/// Huit fois le même octet.
const fn each(byte: u8) -> u64 {
    u64::from_ne_bytes([byte; 8])
}

/// Octets d'un nombre qui se lit plus vite avec ses zéros de tête que sans.
const SHORT: usize = 16;

/// Nombre écrit en chiffres seulement, sans signe ; `None` s'il ne tient pas dans `T`.
pub fn parse_digits<T: FromStr>(text: &str) -> Option<T> {
    if !is_number(text) {
        return None;
    }
    if text.len() <= SHORT {
        return text.parse().ok();
    }
    // Des zéros sans fin ne se calculent pas ; il reste toujours un chiffre à lire.
    match without_leading_zeros(text) {
        "" => "0".parse().ok(),
        digits => digits.parse().ok(),
    }
}

/// Texte sans les retours à la ligne qui le terminent.
pub(crate) fn without_final_newlines(text: &str) -> &str {
    let last = text.bytes().rposition(|byte| byte != b'\n');
    &text[..last.map_or(0, |last| last + 1)]
}

/// Nombre sans les zéros qui le commencent ; vide s'il n'y a rien d'autre.
pub(crate) fn without_leading_zeros(digits: &str) -> &str {
    let zeros = leading(digits, |bytes| bytes == each(b'0'), |byte| byte == b'0');
    &digits[zeros..]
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

/// Arrêts de [`next_line`] pour une unité de travail.
pub(crate) const STOPS_PER_UNIT: u64 = 5;

/// Début de la ligne qui suit celle où est `start`. U+2028 et U+2029 finissent aussi une ligne. Ajoute à `stops` les arrêts
/// de la recherche, sur une fin de ligne ou sur un caractère qui y ressemble (`€`).
pub(crate) fn next_line(text: &str, start: usize, stops: &mut u64) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut start = start;
    loop {
        let end = bytes[start..]
            .iter()
            .position(|byte| LINE_ENDS[usize::from(*byte)])?;
        let end = start + end;
        *stops += 1;
        if bytes[end] != WIDE {
            return Some(end + 1);
        }
        start = end + 3;
        if bytes[end + 1] == 0x80 && matches!(bytes[end + 2], 0xa8 | 0xa9) {
            return Some(start);
        }
    }
}

/// Premier des trois octets de U+2028, de U+2029 et de `€`.
const WIDE: u8 = 0xe2;

/// Octets qui finissent une ligne, ou commencent un caractère qui peut le faire.
const LINE_ENDS: [bool; 256] = {
    let mut ends = [false; 256];
    ends[b'\n' as usize] = true;
    ends[b'\r' as usize] = true;
    ends[WIDE as usize] = true;
    ends
};

/// Longueur en unités UTF-16, celle que mesure JavaScript : un emoji en compte deux.
pub fn utf16_length(text: &str) -> usize {
    text.encode_utf16().count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_blanc_se_reconnait_a_ses_octets_comme_a_son_caractere() {
        for character in '\0'..=char::MAX {
            let written = character.to_string();
            let expected = if is_white_space(character) {
                written.len()
            } else {
                0
            };
            assert_eq!(blank_length(written.as_bytes()), expected, "{written:?}");
        }
    }

    #[test]
    fn un_octet_se_trouve_huit_a_la_fois_comme_un_a_un() {
        let text = "/a//é/.0/\u{80}/\u{af}\u{2f2f}//////////x/abcdefghijklmnopqrstuvwxyz";
        for start in 0..text.len() {
            for end in start..=text.len() {
                let bytes = &text.as_bytes()[start..end];
                for wanted in *b"/xz\\" {
                    let first = bytes.iter().position(|byte| *byte == wanted);
                    let last = bytes.iter().rposition(|byte| *byte == wanted);
                    assert_eq!(byte_position(bytes, wanted), first.unwrap_or(bytes.len()));
                    assert_eq!(last_byte_position(bytes, wanted), last);
                }
            }
        }
    }

    #[test]
    fn un_octet_eloigne_se_trouve_par_grands_blocs_comme_un_a_un() {
        for length in [63, 64, 65, 95, 96, 97, 130, 200] {
            for place in 0..=length {
                let mut bytes = vec![b'a'; length];
                // Un second, plus loin, ne doit pas être trouvé à la place du premier.
                for marked in [place, place + 9, place + 40] {
                    if let Some(byte) = bytes.get_mut(marked) {
                        *byte = b'/';
                    }
                }
                assert_eq!(byte_position(&bytes, b'/'), place, "{length}");
            }
        }
    }

    #[test]
    fn deux_textes_se_comparent_huit_octets_a_la_fois_comme_un_a_un() {
        let texts = [
            "",
            "a",
            "abcdefgh",
            "abcdefghi",
            "abcdefgz",
            "abcdefgé",
            "abcdefg\u{e8}hijklmnop",
            "b",
            "abcdefghijklmnopq",
            "abcdefghijklmnozq",
        ];
        for left in texts {
            for right in texts {
                let pairs = left.bytes().zip(right.bytes());
                let same = pairs.take_while(|(left, right)| left == right).count();
                assert_eq!(common_length(left, right), same / 8 * 8, "{left} {right}");
                assert_eq!(compare(left, right), left.cmp(right), "{left} {right}");
            }
        }
    }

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

    /// Un octet étranger, à chaque place d'un texte lu huit octets à la fois.
    #[test]
    fn les_chiffres_du_debut_s_arretent_au_premier_autre_caractere() {
        for length in 0..20 {
            let digits = "0123456789".repeat(2)[..length].to_owned();
            assert_eq!(digits_length(&digits), length);
            assert_eq!(without_leading_zeros(&"0".repeat(length)), "");
            assert_eq!(is_octal(&digits), length <= 8, "{digits}");
            for other in ["/", ":", "\0", "\u{7f}", "p", "é", "\u{f0b0}", "🙂"] {
                assert_eq!(
                    digits_length(&format!("{digits}{other}01234567")),
                    length,
                    "{other}"
                );
                let zeros = "0".repeat(length) + other;
                assert_eq!(without_leading_zeros(&zeros), other);
            }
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
