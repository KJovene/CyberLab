//! Arguments numériques de `printf`, lus comme le fait bash. Chaque lecture rend aussi le travail qu'elle a fait, en
//! caractères.

use super::decimal::Decimal;
use crate::limits::cost;
use crate::text::{digits_length, is_octal, trim, without_leading_zeros};

/// Chiffres gardés d'un nombre, sans les zéros qui le commencent : assez pour dépasser 64 bits dans toutes les bases, trop
/// peu pour en dépasser 128. Les suivants ne changent plus rien.
const KEPT_DIGITS: usize = 30;

/// Travail de lire un entier, puis un nombre à virgule, même courts ; et de remplacer par 0 un entier absent.
const INTEGER_COST: u64 = 13;
const ABSENT_COST: u64 = 2;
const FLOAT_COST: u64 = 8;

/// Nombre lu dans un argument.
pub(super) struct ReadNumber<T> {
    pub(super) value: T,
    /// Message de bash, s'il en faut un.
    pub(super) error: Option<String>,
    /// Travail fait.
    pub(super) work: u64,
}

/// Ce que bash reproche à un entier.
enum Fault {
    Invalid,
    OutOfRange,
}

impl Fault {
    fn message(&self, argument: &str) -> String {
        match self {
            Self::Invalid => format!("bash: printf: {argument}: invalid number"),
            Self::OutOfRange => {
                format!("bash: printf: warning: {argument}: Numerical result out of range")
            }
        }
    }
}

/// Entier : `0x…` en hexadécimal, `0…` en octal, `'a` le numéro du caractère. Un texte invalide vaut son début lisible
/// (ou 0) ; un nombre hors limites, la limite. Les conversions non signées (`%u %o %x`) vont jusqu'à 2^64 - 1.
pub(super) fn integer(argument: &str, is_unsigned: bool) -> ReadNumber<i128> {
    if argument.is_empty() {
        return ReadNumber {
            value: 0,
            error: None,
            work: ABSENT_COST,
        };
    }
    if let Some(code) = quoted_character(argument) {
        return ReadNumber {
            value: code.into(),
            error: None,
            work: INTEGER_COST,
        };
    }
    let (text, mut work) = trimmed(argument);
    let (value, fault) = written_integer(text, is_unsigned, &mut work);
    ReadNumber {
        value,
        error: fault.map(|fault| fault.message(argument)),
        work: INTEGER_COST + work,
    }
}

/// Nombre à virgule (`%f %e %g`) : 0 et un message s'il est invalide.
pub(super) fn float(argument: &str) -> ReadNumber<f64> {
    if argument.is_empty() {
        return ReadNumber {
            value: 0.0,
            error: None,
            work: 0,
        };
    }
    if let Some(code) = quoted_character(argument) {
        return ReadNumber {
            value: f64::from(code),
            error: None,
            work: FLOAT_COST,
        };
    }
    let (text, mut work) = trimmed(argument);
    let (value, error) = written_float(argument, text, &mut work);
    ReadNumber {
        value,
        error,
        work: FLOAT_COST + work,
    }
}

/// `text` : l'argument, sans les blancs qui l'entourent.
fn written_float(argument: &str, text: &str, work: &mut u64) -> (f64, Option<String>) {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    if hexadecimal(unsigned).is_some() {
        let (value, fault) = written_integer(text, false, work);
        return match fault {
            Some(Fault::Invalid) => (0.0, Some(Fault::Invalid.message(argument))),
            fault => (value as f64, fault.map(|fault| fault.message(text))),
        };
    }
    match Decimal::read(unsigned, work) {
        Some(decimal) => {
            let magnitude = decimal.value(work);
            let is_negative = text.starts_with('-');
            (if is_negative { -magnitude } else { magnitude }, None)
        }
        None if is_special(unsigned) => (text.parse().unwrap_or(f64::NAN), None),
        None => (0.0, Some(Fault::Invalid.message(argument))),
    }
}

/// Numéro du caractère qui suit le guillemet de `'a` ou de `"a`.
fn quoted_character(argument: &str) -> Option<u32> {
    let quoted = argument.strip_prefix(['\'', '"'])?;
    Some(quoted.chars().next().map_or(0, u32::from))
}

/// L'argument sans les blancs qui l'entourent, et le travail de les passer.
fn trimmed(argument: &str) -> (&str, u64) {
    let text = trim(argument);
    (text, cost::read(argument.len() - text.len()))
}

/// Entier écrit en chiffres, dans ses limites.
fn written_integer(text: &str, is_unsigned: bool, work: &mut u64) -> (i128, Option<Fault>) {
    let (sign, unsigned) = match text.strip_prefix('-') {
        Some(rest) => (-1, rest),
        None => (1, text.strip_prefix('+').unwrap_or(text)),
    };
    let (magnitude, is_valid) = match hexadecimal(unsigned) {
        Some(digits) => read_hexadecimal(digits, work),
        None => decimal_or_octal(unsigned, work),
    };
    let maximum = if is_unsigned {
        i128::from(u64::MAX)
    } else {
        i128::from(i64::MAX)
    };
    let value = sign * magnitude;
    let kept = value.clamp(i128::from(i64::MIN), maximum);
    let fault = if !is_valid {
        Some(Fault::Invalid)
    } else if kept != value {
        Some(Fault::OutOfRange)
    } else {
        None
    };
    (kept, fault)
}

/// Valeur des chiffres qui commencent `text`, et s'il n'y a rien d'autre.
fn decimal_or_octal(text: &str, work: &mut u64) -> (i128, bool) {
    let digits = &text[..digits_length(text)];
    *work += cost::scanned(digits.len());
    let is_whole = digits.len() == text.len() && !digits.is_empty();
    // `08` n'est pas octal : il est lu en décimal.
    let is_octal = is_whole && digits.starts_with('0') && is_octal(digits);
    let radix = if is_octal { 8 } else { 10 };
    (value_of(digits, radix, work), is_whole)
}

/// Valeur de ce qui suit `0x`, et si ce sont des chiffres ; sinon le début lisible est ce `0`.
fn read_hexadecimal(digits: &str, work: &mut u64) -> (i128, bool) {
    let other = digits.bytes().position(|byte| !byte.is_ascii_hexdigit());
    *work += 2 * cost::checked(other.unwrap_or(digits.len()));
    if digits.is_empty() || other.is_some() {
        return (0, false);
    }
    (value_of(digits, 16, work), true)
}

/// Nombre écrit dans une base, au plus grand que ses premiers chiffres permettent.
fn value_of(digits: &str, radix: u32, work: &mut u64) -> i128 {
    let significant = without_leading_zeros(digits);
    *work += cost::scanned(digits.len() - significant.len());
    let kept = significant.bytes().take(KEPT_DIGITS);
    kept.fold(0, |value, digit| {
        let digit = char::from(digit).to_digit(radix).unwrap_or(0);
        value * i128::from(radix) + i128::from(digit)
    })
}

/// Ce qui suit `0x`.
fn hexadecimal(unsigned: &str) -> Option<&str> {
    let lower = unsigned.strip_prefix("0x");
    lower.or_else(|| unsigned.strip_prefix("0X"))
}

/// `inf`, `infinity`, `nan`, en majuscules ou non.
fn is_special(text: &str) -> bool {
    let words = ["inf", "infinity", "nan"];
    words.iter().any(|word| text.eq_ignore_ascii_case(word))
}
