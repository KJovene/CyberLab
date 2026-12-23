//! Nombres écrits comme le `printf` de la bibliothèque C : entiers, et nombres à virgule au chiffre près (la valeur
//! exacte du double, arrondie au plus proche, à égalité vers le pair).

use super::directive::Flags;

/// Chiffres exacts d'un double au plus : au-delà, son écriture décimale ne contient que des zéros.
const EXACT_DIGITS: u64 = 1100;

/// Travail d'écrire un nombre à virgule, même simple.
const FLOAT_COST: u64 = 80;
/// Travail d'un chiffre exact : la taille du nombre, divisée par ceci.
const DIGITS_PER_UNIT: u64 = 40;
/// Chiffres exacts que les 53 bits d'un nombre proche de 1 peuvent demander.
const FRACTION_DIGITS: u64 = 53;

/// `%d %i %u %o %x %X`
pub(super) fn integer(
    conversion: char,
    value: i128,
    flags: Flags,
    width: u64,
    precision: Option<u64>,
) -> String {
    let is_signed = matches!(conversion, 'd' | 'i');
    // Un entier négatif écrit sans signe vaut son complément à 2^64.
    let value = if is_signed || value >= 0 {
        value
    } else {
        value + (1_i128 << 64)
    };
    let magnitude = value.unsigned_abs();
    let mut digits = match (precision, conversion) {
        (Some(0), _) if magnitude == 0 => String::new(),
        (_, 'o') => format!("{magnitude:o}"),
        (_, 'x') => format!("{magnitude:x}"),
        (_, 'X') => format!("{magnitude:X}"),
        _ => magnitude.to_string(),
    };
    if let Some(precision) = precision {
        digits = zero_padded(&digits, precision);
    }
    if flags.is_alternate && conversion == 'o' && !digits.starts_with('0') {
        digits.insert(0, '0');
    }
    if flags.is_alternate && matches!(conversion, 'x' | 'X') && magnitude != 0 {
        let prefix = if conversion == 'x' { "0x" } else { "0X" };
        digits.insert_str(0, prefix);
    }
    let sign = if value < 0 {
        "-"
    } else if is_signed && flags.has_plus {
        "+"
    } else if is_signed && flags.has_space {
        " "
    } else {
        ""
    };
    if flags.has_zeros && !flags.is_left && precision.is_none() {
        digits = zero_padded(&digits, width.saturating_sub(sign.len() as u64));
    }
    format!("{sign}{digits}")
}

/// `%e %f %g`, et leurs majuscules.
pub(super) fn float(
    conversion: char,
    number: f64,
    flags: Flags,
    width: u64,
    precision: Option<u64>,
) -> String {
    let lower = conversion.to_ascii_lowercase();
    let mut sign = if number.is_sign_negative() && !number.is_nan() {
        "-"
    } else if flags.has_plus {
        "+"
    } else if flags.has_space && !number.is_nan() {
        " "
    } else {
        ""
    };
    if !number.is_finite() {
        if number.is_nan() && sign == " " {
            sign = "";
        }
        let word = if number.is_nan() { "nan" } else { "inf" };
        return format!("{sign}{}", cased(word, conversion));
    }
    let magnitude = number.abs();
    let precision = precision.unwrap_or(6);
    let mut body = match lower {
        'f' => fixed(magnitude, precision),
        'e' => scientific(magnitude, precision).0,
        _ => general(magnitude, precision, flags.is_alternate),
    };
    body = cased(&body, conversion);
    if flags.has_zeros && !flags.is_left {
        body = zero_padded(&body, width.saturating_sub(sign.len() as u64));
    }
    format!("{sign}{body}")
}

/// Travail de [`float`], en caractères lus. Chaque chiffre exact demande un calcul sur tout le nombre, d'autant plus long que
/// son exposant est grand ; les zéros autour de ces chiffres ne coûtent presque rien.
pub(super) fn cost_of_float(conversion: char, number: f64, precision: Option<u64>) -> u64 {
    if !number.is_finite() || number == 0.0 {
        return FLOAT_COST;
    }
    let precision = precision.unwrap_or(6).min(EXACT_DIGITS) + 1;
    let exponent = number.abs().log10();
    let size = exponent.abs() as u64;
    let (exact, fixed) = if exponent < 0.0 {
        (
            FRACTION_DIGITS + size * 5 / 2,
            precision.saturating_sub(size),
        )
    } else {
        (FRACTION_DIGITS + size, precision + size)
    };
    let (writings, digits) = match conversion.to_ascii_lowercase() {
        'f' => (1, fixed),
        'e' => (1, precision),
        // `%g` essaie une écriture, puis l'autre.
        _ => (2, precision),
    };
    writings * (FLOAT_COST + digits.min(exact) * (size + 10) / DIGITS_PER_UNIT)
}

/// `%g` : la plus courte des deux écritures, zéros de fin retirés sauf avec `#`.
fn general(magnitude: f64, precision: u64, is_alternate: bool) -> String {
    let precision = precision.max(1);
    // Sans `#`, les chiffres au-delà des chiffres exacts ne sont que des zéros, retirés ensuite.
    let precision = if is_alternate {
        precision
    } else {
        precision.min(EXACT_DIGITS)
    };
    let (text, exponent) = scientific(magnitude, precision - 1);
    let mut body = if exponent < -4 || exponent >= i64::try_from(precision).unwrap_or(i64::MAX) {
        text
    } else {
        let decimals = i64::try_from(precision).unwrap_or(i64::MAX) - 1 - exponent;
        fixed(magnitude, u64::try_from(decimals).unwrap_or(0))
    };
    if !is_alternate {
        body = without_trailing_zeros(&body);
    }
    body
}

/// Retire les zéros qui finissent la partie décimale, puis la virgule si elle reste seule.
fn without_trailing_zeros(body: &str) -> String {
    let (mantissa, exponent) = match body.find('e') {
        Some(at) => body.split_at(at),
        None => (body, ""),
    };
    if !mantissa.contains('.') {
        return body.to_owned();
    }
    let mantissa = mantissa.trim_end_matches('0').trim_end_matches('.');
    format!("{mantissa}{exponent}")
}

/// `%.pf`
fn fixed(magnitude: f64, precision: u64) -> String {
    let exact = precision.min(EXACT_DIGITS) as usize;
    let mut text = format!("{magnitude:.exact$}");
    pad_zeros(&mut text, precision - exact as u64);
    text
}

/// `%.pe`, et l'exposant.
fn scientific(magnitude: f64, precision: u64) -> (String, i64) {
    let exact = precision.min(EXACT_DIGITS) as usize;
    let text = format!("{magnitude:.exact$e}");
    let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
    let exponent: i64 = exponent.parse().unwrap_or(0);
    let mut mantissa = mantissa.to_owned();
    pad_zeros(&mut mantissa, precision - exact as u64);
    let sign = if exponent < 0 { '-' } else { '+' };
    let digits = exponent.unsigned_abs();
    (format!("{mantissa}e{sign}{digits:02}"), exponent)
}

/// Zéros ajoutés à la fin d'une partie décimale.
fn pad_zeros(text: &mut String, count: u64) {
    text.push_str(&"0".repeat(count as usize));
}

/// Zéros devant, jusqu'à `width` caractères.
fn zero_padded(text: &str, width: u64) -> String {
    let missing = width.saturating_sub(text.chars().count() as u64);
    let mut padded = "0".repeat(missing as usize);
    padded.push_str(text);
    padded
}

fn cased(text: &str, conversion: char) -> String {
    if conversion.is_ascii_uppercase() {
        text.to_ascii_uppercase()
    } else {
        text.to_owned()
    }
}
