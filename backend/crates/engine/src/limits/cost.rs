//! Ce que coûte un texte que la référence traite sans le compter, en caractères de
//! [`LineWork::charge_uncounted`](super::LineWork::charge_uncounted) : un caractère de travail dure environ 15 ns dans un
//! navigateur. Un texte court ne coûte rien : une ligne ordinaire reste loin de la limite.

use crate::text::{digits_length, marks, without_leading_zeros};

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

/// Nombre d'octets ASCII `wanted` de `text`, comptés huit à la fois : un à un, ce serait plus long que ce qu'on mesure.
pub(crate) fn count(text: &str, wanted: u8) -> u64 {
    let (chunks, rest) = text.as_bytes().as_chunks::<8>();
    let in_chunks = chunks.iter().map(|chunk| marks(*chunk, wanted));
    let in_rest = rest.iter().filter(|byte| **byte == wanted).count();
    in_chunks.map(count_marks).sum::<u64>() + in_rest as u64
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
        }
    }

    /// Un million d'octets, dont une partie seulement est lue.
    #[test]
    fn un_nombre_ne_coute_que_ce_qui_en_est_lu() {
        let long = |piece: &str| piece.repeat(1_000_000 / piece.len());
        for (text, expected) in [
            (long("1"), 12_500),
            (long("0"), 25_000),
            (format!("x{}", long("1")), 0),
            (format!("1x{}", long("1")), 0),
        ] {
            assert_eq!(digits(&text), expected, "{}", &text[..2]);
        }
    }
}
