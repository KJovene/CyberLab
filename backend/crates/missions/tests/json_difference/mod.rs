//! Comparaison de deux valeurs JSON, commune aux rejeux du corpus.

use serde_json::Value;

/// Première différence entre deux valeurs JSON ; les nombres se comparent comme des `f64`.
pub fn difference(place: &str, expected: &Value, actual: &Value) -> Option<String> {
    match (expected, actual) {
        (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => None,
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            let mut pairs = a.iter().zip(b).enumerate();
            pairs.find_map(|(i, (a, b))| difference(&format!("{place}[{i}]"), a, b))
        }
        (Value::Object(a), Value::Object(b)) if a.keys().eq(b.keys()) => a
            .iter()
            .find_map(|(key, value)| difference(&format!("{place}.{key}"), value, &b[key])),
        _ if expected == actual => None,
        _ => Some(format!(
            "{place}\n    attendu : {expected}\n    obtenu  : {actual}"
        )),
    }
}
