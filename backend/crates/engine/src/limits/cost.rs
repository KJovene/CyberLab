//! Ce que coûte un texte que la référence traite sans le compter, en caractères de
//! [`LineWork::charge_uncounted`](super::LineWork::charge_uncounted) : un caractère de travail dure environ 15 ns dans un
//! navigateur. Un texte court ne coûte rien : une ligne ordinaire reste loin de la limite.

use crate::text::{digits_length, trim, without_leading_zeros};

/// Texte recopié d'un bloc, de `bytes` octets.
pub(crate) fn copied(bytes: usize) -> u64 {
    bytes as u64 / 400
}

/// Texte recopié, dont les caractères sont comptés.
pub(crate) fn measured(bytes: usize) -> u64 {
    bytes as u64 / 120
}

/// Texte où un caractère est cherché.
pub(crate) fn searched(bytes: usize) -> u64 {
    bytes as u64 / 16
}

/// Texte lu caractère par caractère.
pub(crate) fn read(bytes: usize) -> u64 {
    bytes as u64 / 4
}

/// Texte dont chaque caractère demande plus d'un examen.
pub(crate) fn examined(bytes: usize) -> u64 {
    bytes as u64 / 2
}

/// Texte où un seul caractère ASCII est cherché : un parcours bien plus rapide que les autres.
pub(crate) fn scanned(bytes: usize) -> u64 {
    bytes as u64 / 80
}

/// Texte dont chaque octet est comparé à quelques autres.
pub(crate) fn checked(bytes: usize) -> u64 {
    bytes as u64 / 24
}

/// Chemin simplifié : ses caractères, chacun de ses `/`, et chaque nom à garder. `.` et `..` coûtent moins.
pub(crate) fn path(path: &str) -> u64 {
    let slashes = count(path, b'/');
    if slashes == 0 {
        // Un seul nom : un parcours de moins.
        return 9 * copied(path.len());
    }
    // Quelques `/` dans un long texte : les noms ne valent pas un second parcours.
    if slashes < path.len() as u64 / 32 {
        return 3 * measured(path.len()) + slashes * 7 / 5;
    }
    let (names, dots) = names_and_dots(path);
    let others = (path.len() as u64 - slashes).saturating_sub(dots * 3 / 4);
    // Les `/` répétés se passent d'un trait.
    let repeated = slashes - names;
    3 * measured(path.len()) + (names + names.min(others)) * 7 / 10 + repeated / 8
}

/// Nombre de noms finis par un `/` dans un chemin, et de points proches d'un `/`.
fn names_and_dots(path: &str) -> (u64, u64) {
    let (mut names, mut dots) = (0, 0);
    let mut previous = 0;
    let mut read = |chunk: [u8; 8]| {
        let slashes = marks(chunk, b'/');
        if slashes != 0 {
            // Un `/` qui en suit un autre, celui du groupe précédent compris, ne finit aucun nom.
            names += count_marks(slashes & !(slashes << 8 | previous >> 56));
            dots += count_marks(marks(chunk, b'.'));
        }
        previous = slashes;
    };
    let (chunks, rest) = path.as_bytes().as_chunks::<8>();
    for chunk in chunks {
        read(*chunk);
    }
    let mut last = [0; 8];
    last[..rest.len()].copy_from_slice(rest);
    read(last);
    (names, dots)
}

/// Nombre d'octets ASCII `wanted` de `text`, comptés huit à la fois : un à un, ce serait plus long que ce qu'on mesure.
pub(crate) fn count(text: &str, wanted: u8) -> u64 {
    let (chunks, rest) = text.as_bytes().as_chunks::<8>();
    let in_chunks = chunks.iter().map(|chunk| marks(*chunk, wanted));
    let in_rest = rest.iter().filter(|byte| **byte == wanted).count();
    in_chunks.map(count_marks).sum::<u64>() + in_rest as u64
}

/// Le bit de poids fort de chaque octet égal à `wanted`, le premier du texte étant celui de poids faible.
fn marks(chunk: [u8; 8], wanted: u8) -> u64 {
    const LOW: u64 = u64::from_le_bytes([0x7f; 8]);
    // Un octet égal à `wanted` devient nul ; ceux-là seuls gardent leur bit de poids fort à zéro.
    let different = u64::from_le_bytes(chunk) ^ u64::from_le_bytes([wanted; 8]);
    !(((different & LOW) + LOW) | different | LOW)
}

fn count_marks(marks: u64) -> u64 {
    u64::from(marks.count_ones())
}

/// Nombre écrit en chiffres : seuls ceux qui commencent `text` sont lus, et ses zéros de tête une fois de plus.
pub(crate) fn digits(text: &str) -> u64 {
    let digits = &text[..digits_length(text)];
    let zeros = digits.len() - without_leading_zeros(digits).len();
    scanned(digits.len() + zeros)
}

/// Nombre écrit en chiffres, avec un signe et entre des blancs.
pub(crate) fn number(text: &str) -> u64 {
    let trimmed = trim(text);
    let unsigned = trimmed.strip_prefix(['+', '-']).unwrap_or(trimmed);
    read(text.len() - trimmed.len()) + digits(unsigned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn les_octets_sont_comptes_huit_a_la_fois_comme_un_a_un() {
        let text = "/a//é/.0/\u{80}/\u{af}\u{2f2f}//////////x/".repeat(3);
        for start in (0..text.len()).filter(|start| text.is_char_boundary(*start)) {
            let text = &text[start..];
            let expected = text.bytes().filter(|byte| *byte == b'/').count();
            assert_eq!(count(text, b'/'), expected as u64, "{text}");
            let names = text
                .split_inclusive('/')
                .filter(|name| name.len() > 1 && name.ends_with('/'));
            // Un texte qui commence par un `/` compte un nom vide de plus.
            let names = names.count() as u64 + u64::from(text.starts_with('/'));
            assert_eq!(names_and_dots(text).0, names, "{text}");
        }
    }

    /// Un million d'octets, dont une partie seulement est lue.
    #[test]
    fn un_nombre_ne_coute_que_ce_qui_en_est_lu() {
        let long = |piece: &str| piece.repeat(1_000_000 / piece.len());
        for (text, expected) in [
            (long("1"), 12_500),
            (long("0"), 25_000),
            (format!("-{}", long("1")), 12_500),
            (format!("x{}", long("1")), 0),
            (format!("1x{}", long("1")), 0),
            (long(" "), 250_000),
            (format!("{} 1", long(" ")), 250_000),
        ] {
            assert_eq!(number(&text), expected, "{}", &text[..2]);
        }
    }

    /// 100 000 étages.
    #[test]
    fn un_chemin_coute_ses_etages() {
        for (piece, expected) in [
            ("aaa", 6_750),
            ("aa/", 147_500),
            ("../", 112_500),
            ("./", 92_498),
            ("///", 44_999),
        ] {
            assert_eq!(path(&piece.repeat(100_000)), expected, "{piece}");
        }
    }
}
