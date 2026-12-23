//! Arguments numériques de `printf`, lus comme le fait bash.

use crate::text::{trim, without_leading_zeros};

/// Entier lu dans un argument, et le message de bash s'il en faut un.
pub(super) struct ReadInteger {
    pub(super) value: i128,
    pub(super) error: Option<String>,
}

/// Entier : `0x…` en hexadécimal, `0…` en octal, `'a` le numéro du caractère. Un texte invalide vaut son début lisible
/// (ou 0) ; un nombre hors limites, la limite. Les conversions non signées (`%u %o %x`) vont jusqu'à 2^64 - 1.
pub(super) fn integer(argument: &str, is_unsigned: bool) -> ReadInteger {
    let ok = |value| ReadInteger { value, error: None };
    if argument.is_empty() {
        return ok(0);
    }
    if let Some(quoted) = argument.strip_prefix(['\'', '"']) {
        return ok(quoted
            .chars()
            .next()
            .map_or(0, |c| i128::from(u32::from(c))));
    }
    let text = trim(argument);
    let (is_negative, unsigned) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let hexadecimal = unsigned
        .strip_prefix("0x")
        .or_else(|| unsigned.strip_prefix("0X"));
    let parsed = match hexadecimal {
        Some(hex) => digits(hex, 16),
        // `08` n'est pas octal : il est lu en décimal.
        None if unsigned.len() > 1 && unsigned.starts_with('0') => {
            digits(&unsigned[1..], 8).or_else(|| digits(unsigned, 10))
        }
        None => digits(unsigned, 10),
    };
    let sign = if is_negative { -1 } else { 1 };
    let maximum = if is_unsigned {
        i128::from(u64::MAX)
    } else {
        i128::from(i64::MAX)
    };
    let minimum = i128::from(i64::MIN);
    let Some(magnitude) = parsed else {
        // Le début lisible, borné comme le reste.
        let readable = unsigned.trim_start_matches(|c: char| c.is_ascii_digit());
        let value = digits(&unsigned[..unsigned.len() - readable.len()], 10).unwrap_or(0);
        return ReadInteger {
            value: (sign * value).clamp(minimum, maximum),
            error: Some(format!("bash: printf: {argument}: invalid number")),
        };
    };
    let value = sign * magnitude;
    if value > maximum || value < minimum {
        return ReadInteger {
            value: value.clamp(minimum, maximum),
            error: Some(format!(
                "bash: printf: warning: {argument}: Numerical result out of range"
            )),
        };
    }
    ok(value)
}

/// Nombre écrit dans une base, saturé bien au-delà de 64 bits ; `None` s'il est vide ou contient autre chose.
fn digits(text: &str, radix: u32) -> Option<i128> {
    if text.is_empty() {
        return None;
    }
    // Des zéros sans fin ne se calculent pas.
    let text = without_leading_zeros(text);
    text.chars().try_fold(0_i128, |value, character| {
        let digit = character.to_digit(radix)?;
        let value = value.saturating_mul(i128::from(radix));
        Some(value.saturating_add(i128::from(digit)))
    })
}

/// Nombre à virgule (`%f %e %g`) : 0 et un message s'il est invalide.
pub(super) fn float(argument: &str) -> (f64, Option<String>) {
    if argument.is_empty() {
        return (0.0, None);
    }
    if let Some(quoted) = argument.strip_prefix(['\'', '"']) {
        let code = quoted.chars().next().map_or(0, u32::from);
        return (f64::from(code), None);
    }
    let text = trim(argument);
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let hexadecimal = unsigned
        .strip_prefix("0x")
        .or_else(|| unsigned.strip_prefix("0X"));
    if hexadecimal.is_some_and(|hex| digits(hex, 16).is_some()) {
        let read = integer(text, false);
        return (read.value as f64, read.error);
    }
    if is_decimal(unsigned) || is_special(unsigned) {
        return (text.parse().unwrap_or(f64::NAN), None);
    }
    (
        0.0,
        Some(format!("bash: printf: {argument}: invalid number")),
    )
}

/// `12`, `1.`, `.5`, `1.5e-3`.
fn is_decimal(text: &str) -> bool {
    let (mantissa, exponent) = match text.find(['e', 'E']) {
        Some(at) => (&text[..at], Some(&text[at + 1..])),
        None => (text, None),
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let is_digits = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());
    let has_digits = !whole.is_empty() || !fraction.is_empty();
    let is_mantissa = has_digits && is_digits(whole) && is_digits(fraction);
    let is_exponent = exponent.is_none_or(|exponent| {
        let digits = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
        !digits.is_empty() && is_digits(digits)
    });
    is_mantissa && is_exponent
}

/// `inf`, `infinity`, `nan`, en majuscules ou non.
fn is_special(text: &str) -> bool {
    let words = ["inf", "infinity", "nan"];
    words.iter().any(|word| text.eq_ignore_ascii_case(word))
}
