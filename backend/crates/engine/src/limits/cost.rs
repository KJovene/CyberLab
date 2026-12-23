//! Ce que coûte un texte que la référence traite sans le compter, en caractères de
//! [`LineWork::charge_uncounted`](super::LineWork::charge_uncounted) : un caractère de travail dure environ 15 ns dans un
//! navigateur. Un texte court ne coûte rien : une ligne ordinaire reste loin de la limite.

/// Un étage d'un chemin, même court.
const STAGE_COST: u64 = 3;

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
    bytes as u64 / 40
}

/// Chemin simplifié : ses caractères, et chacun de ses étages.
pub(crate) fn path(path: &str) -> u64 {
    3 * measured(path.len()) + count(path, b'/') * STAGE_COST
}

/// Nombre d'octets ASCII `wanted` de `text`, comptés huit à la fois : un à un, ce serait plus long que ce qu'on mesure.
pub(crate) fn count(text: &str, wanted: u8) -> u64 {
    const LOW: u64 = u64::from_ne_bytes([0x7f; 8]);
    let same = u64::from_ne_bytes([wanted; 8]);
    let (chunks, rest) = text.as_bytes().as_chunks::<8>();
    let in_chunks = chunks.iter().map(|chunk| {
        // Un octet égal à `wanted` devient nul ; ceux-là seuls gardent leur bit de poids fort à zéro.
        let different = u64::from_ne_bytes(*chunk) ^ same;
        let marked = ((different & LOW) + LOW) | different | LOW;
        u64::from(marked.count_zeros())
    });
    let in_rest = rest.iter().filter(|byte| **byte == wanted).count();
    in_chunks.sum::<u64>() + in_rest as u64
}

/// Nombre écrit en chiffres : un autre texte est refusé dès son premier caractère.
pub(crate) fn number(text: &str) -> u64 {
    if text.starts_with(|first: char| first.is_ascii_digit() || matches!(first, '+' | '-')) {
        2 * searched(text.len())
    } else {
        0
    }
}

/// Le même, dont les blancs qui l'entourent sont passés.
pub(crate) fn trimmed_number(text: &str) -> u64 {
    if text.starts_with(char::is_whitespace) {
        read(text.len())
    } else {
        number(text)
    }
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
}
