//! Suites entre accolades : `1..5`, `a..e`, `01..10..2`.

use super::{MAX_WORDS, WORD_LIMIT};
use crate::limits::LimitExceeded;
use crate::text::is_number;

/// Au-delà, JavaScript ne compte plus juste : le texte n'est pas une suite.
const MAX_BOUND: u64 = (1 << 53) - 1;

/// Mots d'une suite ; `None` si le texte n'en est pas une.
pub(super) fn words_of(text: &str) -> Result<Option<Vec<String>>, LimitExceeded> {
    let parts: Vec<&str> = text.split("..").collect();
    let (first, last, step) = match parts[..] {
        [first, last] => (first, last, "1"),
        [first, last, step] if is_integer(step) => (first, last, step),
        _ => return Ok(None),
    };
    // Une suite de pas nul avance de 1 en 1.
    let step = step.trim_start_matches('-').parse().unwrap_or(i64::MAX);
    let step = step.max(1);
    let words = if let (Some(first), Some(last)) = (letter(first), letter(last)) {
        let letters = progression(first, last, step)?;
        let letters = letters.filter_map(|code| u8::try_from(code).ok());
        letters.map(|code| char::from(code).to_string()).collect()
    } else if let (Some(low), Some(high)) = (bound(first), bound(last)) {
        // `{01..10}` : autant de chiffres partout.
        let width = if has_leading_zero(first) || has_leading_zero(last) {
            first.len().max(last.len())
        } else {
            0
        };
        let numbers = progression(low, high, step)?;
        numbers
            .map(|number| {
                let sign = if number < 0 { "-" } else { "" };
                let digits = width.saturating_sub(sign.len());
                format!("{sign}{:0>digits$}", number.unsigned_abs())
            })
            .collect()
    } else {
        return Ok(None);
    };
    Ok(Some(words))
}

/// Nombres de `first` à `last`, dans un sens ou dans l'autre.
fn progression(
    first: i64,
    last: i64,
    step: i64,
) -> Result<impl Iterator<Item = i64>, LimitExceeded> {
    let steps = (last - first).abs() / step;
    if steps >= MAX_WORDS as i64 {
        return Err(WORD_LIMIT);
    }
    let direction = if first <= last { 1 } else { -1 };
    Ok((0..=steps).map(move |index| first + direction * index * step))
}

fn letter(text: &str) -> Option<i64> {
    match text.as_bytes() {
        [letter] if letter.is_ascii_alphabetic() => Some(i64::from(*letter)),
        _ => None,
    }
}

fn bound(text: &str) -> Option<i64> {
    let number: i64 = is_integer(text).then(|| text.parse().ok()).flatten()?;
    (number.unsigned_abs() <= MAX_BOUND).then_some(number)
}

fn is_integer(text: &str) -> bool {
    is_number(text.strip_prefix('-').unwrap_or(text))
}

fn has_leading_zero(text: &str) -> bool {
    let digits = text.strip_prefix('-').unwrap_or(text);
    digits.len() > 1 && digits.starts_with('0')
}
