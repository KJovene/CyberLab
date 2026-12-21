//! Lecture du JSON reçu d'un navigateur ou relu de la base.
//!
//! JavaScript accepte et écrit des moitiés d'emoji (`"\ud83d"`), que Rust refuse. Un seul caractère abîmé ne doit
//! pas faire perdre toute une partie : il est lu comme U+FFFD, le caractère de remplacement.

use std::borrow::Cow;

use serde_json::Value;
use thiserror::Error;

/// Listes et objets imbriqués que `serde_json` accepte de lire.
pub const MAX_NESTING: usize = 127;

const REPLACEMENT: &str = "\\uFFFD";
/// Longueur de `\uXXXX`.
const ESCAPE_LENGTH: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum JsonError {
    #[error("JSON invalide")]
    Malformed,
    #[error("plus de {MAX_NESTING} niveaux d'imbrication")]
    TooDeep,
}

pub fn parse(text: &str) -> Result<Value, JsonError> {
    serde_json::from_str(&repair_surrogates(text)).map_err(|_| {
        if nesting(text) > MAX_NESTING {
            JsonError::TooDeep
        } else {
            JsonError::Malformed
        }
    })
}

/// Remplace chaque moitié d'emoji isolée. Une barre oblique inverse n'existe qu'à l'intérieur des chaînes : il
/// suffit de suivre les échappements.
fn repair_surrogates(text: &str) -> Cow<'_, str> {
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

/// Plus grand nombre de listes et d'objets ouverts en même temps.
fn nesting(text: &str) -> usize {
    let (mut depth, mut deepest) = (0_usize, 0);
    let mut in_string = false;
    let mut bytes = text.bytes();
    while let Some(byte) = bytes.next() {
        match byte {
            b'"' => in_string = !in_string,
            b'\\' if in_string => {
                bytes.next();
            }
            b'[' | b'{' if !in_string => {
                depth += 1;
                deepest = deepest.max(depth);
            }
            b']' | b'}' if !in_string => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    deepest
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
            assert_eq!(parse(text), Ok(json!(expected)), "{text}");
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
            assert_eq!(parse(text), Ok(json!(expected)), "{text}");
        }
        assert!(matches!(
            repair_surrogates(r#"{"a":"é"}"#),
            Cow::Borrowed(_)
        ));
    }

    #[test]
    fn une_cle_abimee_est_lue_aussi() {
        assert_eq!(parse(r#"{"\ud83d":1}"#), Ok(json!({ "\u{FFFD}": 1 })));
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
            assert_eq!(parse(text), Err(JsonError::Malformed), "{text}");
        }
    }

    #[test]
    fn une_imbrication_trop_profonde_est_signalee_a_part() {
        let nested = |depth| format!("{}{}", "[".repeat(depth), "]".repeat(depth));
        assert!(parse(&nested(MAX_NESTING)).is_ok());
        assert_eq!(parse(&nested(MAX_NESTING + 1)), Err(JsonError::TooDeep));
        // Des crochets dans une chaîne n'imbriquent rien.
        let brackets = format!(r#"["\"{}", oups]"#, "[".repeat(200));
        assert_eq!(parse(&brackets), Err(JsonError::Malformed));
    }
}
