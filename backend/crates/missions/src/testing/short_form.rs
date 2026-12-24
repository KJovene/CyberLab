//! Forme courte des très gros textes et des très longues listes du corpus : `tools/corpus/compact.ts`.

use serde_json::{Value, json};

/// Au-delà, en octets, un texte est remplacé par sa forme courte.
const MAX_TEXT_BYTES: usize = 8192;
/// Au-delà, une liste l'est aussi.
const MAX_LIST_LENGTH: usize = 200;
/// Caractères gardés à chaque bout d'un texte, éléments gardés à chaque bout d'une liste.
const TEXT_EDGE: usize = 100;
const LIST_EDGE: usize = 3;

pub fn short_text(text: &str) -> Value {
    if text.len() <= MAX_TEXT_BYTES {
        return json!(text);
    }
    let characters: Vec<char> = text.chars().collect();
    let edge = |part: &[char]| part.iter().collect::<String>();
    json!({
        "bytes": text.len(),
        "fnv1a32": fnv1a32(text),
        "start": edge(&characters[..TEXT_EDGE]),
        "end": edge(&characters[characters.len() - TEXT_EDGE..]),
    })
}

pub fn short_list(items: Vec<Value>) -> Value {
    if items.len() <= MAX_LIST_LENGTH {
        return Value::Array(items);
    }
    // Les clés d'une `Value` sont triées, comme celles de la forme attendue.
    let text: String = items.iter().map(|item| format!("{item}\n")).collect();
    json!({
        "count": items.len(),
        "fnv1a32": fnv1a32(&text),
        "first": items[..LIST_EDGE],
        "last": items[items.len() - LIST_EDGE..],
    })
}

/// Empreinte FNV-1a de 32 bits, en 8 chiffres hexadécimaux.
pub fn fnv1a32(text: &str) -> String {
    let hash = text.bytes().fold(0x811c_9dc5_u32, |hash, byte| {
        (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    });
    format!("{hash:08x}")
}
