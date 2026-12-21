//! Lecture du JSON reçu d'un navigateur ou relu de la base.
//!
//! JavaScript accepte et écrit des moitiés d'emoji (`"\ud83d"`), que Rust refuse. Un seul caractère abîmé ne doit
//! pas faire perdre toute une partie : il est lu comme U+FFFD, le caractère de remplacement.

use std::borrow::Cow;

use serde_json::Value;

const REPLACEMENT: &str = "\\uFFFD";
/// Longueur de `\uXXXX`.
const ESCAPE_LENGTH: usize = 6;

/// Lit une valeur entière. À réserver aux textes dont la taille est limitée : une liste de petits objets occupe cent
/// fois la place de son texte.
pub fn parse(text: &str) -> serde_json::Result<Value> {
    serde_json::from_str(&repair(text))
}

/// Remplace chaque moitié d'emoji isolée. Une barre oblique inverse n'existe qu'à l'intérieur des chaînes : il
/// suffit de suivre les échappements.
pub fn repair(text: &str) -> Cow<'_, str> {
    let bytes = text.as_bytes();
    let mut repaired = String::new();
    let mut copied = 0;
    let mut position = 0;
    while let Some(offset) = find_backslash(bytes, position) {
        let next = offset + ESCAPE_LENGTH;
        match code_unit(bytes, offset) {
            Some(0xD800..=0xDBFF) if matches!(code_unit(bytes, next), Some(0xDC00..=0xDFFF)) => {
                position = next + ESCAPE_LENGTH;
            }
            Some(0xD800..=0xDFFF) => {
                // Même longueur avant et après.
                repaired.reserve_exact(text.len() - repaired.len());
                repaired.push_str(&text[copied..offset]);
                repaired.push_str(REPLACEMENT);
                copied = next;
                position = next;
            }
            Some(_) => position = next,
            // `\\`, `\n`… : le caractère échappé ne commence pas un autre échappement.
            None => position = offset + 2,
        }
    }
    if copied == 0 {
        return Cow::Borrowed(text);
    }
    repaired.push_str(&text[copied..]);
    Cow::Owned(repaired)
}

fn find_backslash(bytes: &[u8], from: usize) -> Option<usize> {
    let rest = bytes.get(from..)?;
    Some(from + rest.iter().position(|byte| *byte == b'\\')?)
}

/// Valeur de l'échappement `\uXXXX` placé à `offset`.
fn code_unit(bytes: &[u8], offset: usize) -> Option<u16> {
    let digits = bytes
        .get(offset..offset + ESCAPE_LENGTH)?
        .strip_prefix(b"\\u")?;
    digits.iter().try_fold(0, |unit, digit| {
        let digit = char::from(*digit).to_digit(16)?;
        Some(unit * 16 + digit as u16)
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn une_moitie_d_emoji_isolee_devient_le_caractere_de_remplacement() {
        for (text, expected) in [
            (r#""a\ud83dz""#, "a\u{FFFD}z"),
            (r#""\uDD11""#, "\u{FFFD}"),
            (r#""\ud83d\ud83d\udd11""#, "\u{FFFD}🔑"),
            (r#""\udd11\ud83d""#, "\u{FFFD}\u{FFFD}"),
            (r#""\ud83d\n""#, "\u{FFFD}\n"),
            (r#""\ud83dé""#, "\u{FFFD}é"),
        ] {
            assert_eq!(parse(text).unwrap(), json!(expected), "{text}");
        }
    }

    #[test]
    fn le_reste_du_texte_est_garde_tel_quel() {
        for (text, expected) in [
            (r#""\ud83d\udd11 🔑 \u00e9""#, "🔑 🔑 é"),
            // Une barre oblique inverse échappée, suivie du texte « ud83d ».
            (r#""\\ud83d""#, r"\ud83d"),
            (r#""\\\ud83d""#, "\\\u{FFFD}"),
        ] {
            assert_eq!(parse(text).unwrap(), json!(expected), "{text}");
        }
        assert!(matches!(repair(r#"{"a":"é"}"#), Cow::Borrowed(_)));
    }

    #[test]
    fn une_cle_abimee_est_lue_aussi() {
        assert_eq!(parse(r#"{"\ud83d":1}"#).unwrap(), json!({ "\u{FFFD}": 1 }));
    }

    #[test]
    fn un_json_invalide_reste_refuse() {
        for text in [
            "",
            "{pas du json",
            r#""\é""#,
            r#""\u12"#,
            r#""\u+123""#,
            r#""\ud83d"#,
            "\"\\",
        ] {
            assert!(parse(text).is_err(), "{text}");
        }
    }
}
