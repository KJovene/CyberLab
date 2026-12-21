use std::collections::BTreeMap;

use crate::world::HttpRequest;

const FORM_TYPE: &str = "application/x-www-form-urlencoded";

/// Champs du corps d'une requête, s'il est annoncé comme un formulaire.
pub(super) fn submitted_form(request: &HttpRequest) -> BTreeMap<String, String> {
    let content_type = request.headers().get("Content-Type").unwrap_or_default();
    if content_type.to_ascii_lowercase().starts_with(FORM_TYPE) {
        parse_form(request.body())
    } else {
        BTreeMap::new()
    }
}

/// Champs d'un texte `a=1&b=x%20y` (paramètres d'une adresse ou formulaire). Le dernier champ d'un même nom
/// l'emporte.
pub(super) fn parse_form(text: &str) -> BTreeMap<String, String> {
    text.split('&')
        .filter(|field| !field.is_empty())
        .map(|field| {
            let (name, value) = field.split_once('=').unwrap_or((field, ""));
            (decode(name), decode(value))
        })
        .collect()
}

/// Décode `+` et `%XX`. Un texte qui contient une séquence `%` invalide ne garde que ses `+` décodés.
fn decode(text: &str) -> String {
    let spaced = text.replace('+', " ");
    percent_decode(&spaced).unwrap_or(spaced)
}

fn percent_decode(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, after)) = rest.split_first() {
        if byte == b'%' {
            let (digits, after) = after.split_at_checked(2)?;
            bytes.push(hex_digit(digits[0])? * 16 + hex_digit(digits[1])?);
            rest = after;
        } else {
            bytes.push(byte);
            rest = after;
        }
    }
    String::from_utf8(bytes).ok()
}

fn hex_digit(byte: u8) -> Option<u8> {
    let digit = char::from(byte).to_digit(16)?;
    u8::try_from(digit).ok()
}
