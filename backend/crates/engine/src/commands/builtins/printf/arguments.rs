//! Arguments numériques de `printf`, lus comme le fait bash.

use crate::limits::cost;
use crate::text::{digits_length, is_number, is_octal, trim, without_leading_zeros};

/// Chiffres gardés d'un nombre, sans les zéros qui le commencent : assez pour dépasser 64 bits dans toutes les bases, trop
/// peu pour en dépasser 128. Les suivants ne changent plus rien.
const KEPT_DIGITS: usize = 30;

/// Entier lu dans un argument, et le message de bash s'il en faut un.
pub(super) struct ReadInteger {
    pub(super) value: i128,
    pub(super) error: Option<String>,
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

/// Travail de lire un entier, puis un nombre à virgule, même courts ; et de remplacer par 0 un entier absent.
const INTEGER_COST: u64 = 13;
const ABSENT_COST: u64 = 2;
const FLOAT_COST: u64 = 8;

/// Travail de lire un entier, en caractères.
pub(super) fn cost_of_integer(argument: &str) -> u64 {
    if argument.is_empty() {
        return ABSENT_COST;
    }
    let digits = unsigned(argument);
    let read = match hexadecimal(digits) {
        Some(digits) => 2 * cost::checked(digits.len()),
        None => cost::number(argument),
    };
    INTEGER_COST + read
}

/// Travail de lire un nombre à virgule. Des zéros sans fin et un long exposant se calculent plus lentement.
pub(super) fn cost_of_float(argument: &str) -> u64 {
    if argument.is_empty() {
        return 0;
    }
    let digits = unsigned(argument);
    if let Some(digits) = hexadecimal(digits) {
        return FLOAT_COST + 3 * cost::searched(digits.len());
    }
    let read = match decimal_lengths(digits) {
        Some((mantissa, exponent)) => {
            let zeros = digits.len() - without_leading_zeros(digits).len();
            2 * cost::scanned(mantissa)
                + cost::searched(zeros)
                + cost::checked(zeros)
                + cost::searched(exponent)
                + cost::checked(exponent)
        }
        None => cost::number(argument),
    };
    FLOAT_COST + read
}

/// Sans le signe.
fn unsigned(text: &str) -> &str {
    text.strip_prefix(['+', '-']).unwrap_or(text)
}

/// Entier : `0x…` en hexadécimal, `0…` en octal, `'a` le numéro du caractère. Un texte invalide vaut son début lisible
/// (ou 0) ; un nombre hors limites, la limite. Les conversions non signées (`%u %o %x`) vont jusqu'à 2^64 - 1.
pub(super) fn integer(argument: &str, is_unsigned: bool) -> ReadInteger {
    if let Some(quoted) = argument.strip_prefix(['\'', '"']) {
        let code = quoted.chars().next().map_or(0, u32::from);
        return ReadInteger {
            value: code.into(),
            error: None,
        };
    }
    let (value, fault) = if argument.is_empty() {
        (0, None)
    } else {
        written_integer(trim(argument), is_unsigned)
    };
    ReadInteger {
        value,
        error: fault.map(|fault| fault.message(argument)),
    }
}

/// Entier écrit en chiffres, dans ses limites. Chaque chiffre n'est lu que deux fois, même si le nombre est invalide.
fn written_integer(text: &str, is_unsigned: bool) -> (i128, Option<Fault>) {
    let (sign, unsigned) = match text.strip_prefix('-') {
        Some(rest) => (-1, rest),
        None => (1, text.strip_prefix('+').unwrap_or(text)),
    };
    let (magnitude, is_valid) = match hexadecimal(unsigned) {
        Some(digits) if is_hexadecimal(digits) => (value_of(digits, 16), true),
        // Son début lisible est le `0` de `0x`.
        Some(_) => (0, false),
        None => decimal_or_octal(unsigned),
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
fn decimal_or_octal(text: &str) -> (i128, bool) {
    let digits = &text[..digits_length(text)];
    let is_whole = digits.len() == text.len() && !digits.is_empty();
    // `08` n'est pas octal : il est lu en décimal.
    let is_octal = is_whole && digits.starts_with('0') && is_octal(digits);
    (value_of(digits, if is_octal { 8 } else { 10 }), is_whole)
}

/// Nombre écrit dans une base, au plus grand que ses premiers chiffres permettent.
fn value_of(digits: &str, radix: u32) -> i128 {
    let digits = without_leading_zeros(digits).bytes().take(KEPT_DIGITS);
    digits.fold(0, |value, digit| {
        let digit = char::from(digit).to_digit(radix).unwrap_or(0);
        value * i128::from(radix) + i128::from(digit)
    })
}

/// Ce qui suit `0x`.
fn hexadecimal(unsigned: &str) -> Option<&str> {
    let lower = unsigned.strip_prefix("0x");
    lower.or_else(|| unsigned.strip_prefix("0X"))
}

fn is_hexadecimal(digits: &str) -> bool {
    !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_hexdigit())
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
    let unsigned = unsigned(text);
    if hexadecimal(unsigned).is_some_and(is_hexadecimal) {
        let (value, fault) = written_integer(text, false);
        return (value as f64, fault.map(|fault| fault.message(text)));
    }
    if decimal_lengths(unsigned).is_some() || is_special(unsigned) {
        return (text.parse().unwrap_or(f64::NAN), None);
    }
    (0.0, Some(Fault::Invalid.message(argument)))
}

/// Longueurs de la mantisse et de l'exposant de `12`, `1.`, `.5` ou `1.5e-3` ; `None` pour un autre texte, lu jusqu'au
/// premier caractère interdit.
fn decimal_lengths(text: &str) -> Option<(usize, usize)> {
    let (whole, rest) = text.split_at(digits_length(text));
    let (fraction, rest) = match rest.strip_prefix('.') {
        Some(rest) => rest.split_at(digits_length(rest)),
        None => ("", rest),
    };
    let exponent = rest.strip_prefix(['e', 'E']);
    let is_whole = match exponent {
        Some(exponent) => is_number(exponent.strip_prefix(['+', '-']).unwrap_or(exponent)),
        None => rest.is_empty(),
    };
    let mantissa = whole.len() + fraction.len();
    (mantissa > 0 && is_whole).then_some((mantissa, exponent.map_or(0, str::len)))
}

/// `inf`, `infinity`, `nan`, en majuscules ou non.
fn is_special(text: &str) -> bool {
    let words = ["inf", "infinity", "nan"];
    words.iter().any(|word| text.eq_ignore_ascii_case(word))
}
