//! Adresses et latences du réseau simulé.

/// Quatre nombres de 0 à 255, d'un à trois chiffres chacun.
pub fn is_ipv4(text: &str) -> bool {
    let is_octet = |part: &str| {
        (1..=3).contains(&part.len())
            && part.bytes().all(|byte| byte.is_ascii_digit())
            && part.parse::<u16>().is_ok_and(|octet| octet <= 255)
    };
    text.split('.').count() == 4 && text.split('.').all(is_octet)
}

/// Adresse par laquelle une machine se désigne elle-même.
pub(super) fn is_loopback(target: &str) -> bool {
    let name = target.to_lowercase();
    name == "localhost"
        || name == "localhost.localdomain"
        || (is_ipv4(&name) && name.starts_with("127."))
}

/// Latence d'une adresse en millisecondes, entre 0,2 et 1,5 : toujours la même pour la même adresse.
pub fn latency_ms(ip: &str) -> f64 {
    let hash = ip.encode_utf16().fold(0_u32, |hash, unit| {
        hash.wrapping_mul(31).wrapping_add(u32::from(unit))
    });
    0.2 + f64::from(hash % 131) / 100.0
}
