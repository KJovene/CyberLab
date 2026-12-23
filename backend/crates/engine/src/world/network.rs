//! Adresses et latences du réseau simulé.

use crate::text::parse_digits;

/// Quatre nombres de 0 à 255, d'un à trois chiffres chacun.
pub fn is_ipv4(text: &str) -> bool {
    let is_octet = |part: &str| part.len() <= 3 && parse_digits::<u8>(part).is_some();
    let mut parts = text.splitn(5, '.');
    (0..4).all(|_| parts.next().is_some_and(is_octet)) && parts.next().is_none()
}

/// Adresse par laquelle une machine se désigne elle-même.
pub(super) fn is_loopback(target: &str) -> bool {
    is_same_name(target, "localhost")
        || is_same_name(target, "localhost.localdomain")
        || (target.starts_with("127.") && is_ipv4(target))
}

/// Deux noms de machine égaux, majuscules et minuscules confondues ; la comparaison s'arrête à la première différence.
pub(super) fn is_same_name(left: &str, right: &str) -> bool {
    let left = left.chars().flat_map(char::to_lowercase);
    left.eq(right.chars().flat_map(char::to_lowercase))
}

/// Latence d'une adresse en millisecondes, entre 0,2 et 1,5 : toujours la même pour la même adresse.
pub fn latency_ms(ip: &str) -> f64 {
    let hash = ip.encode_utf16().fold(0_u32, |hash, unit| {
        hash.wrapping_mul(31).wrapping_add(u32::from(unit))
    });
    0.2 + f64::from(hash % 131) / 100.0
}
