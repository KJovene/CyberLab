//! Nombres écrits comme le `printf` de la bibliothèque C : entiers, et nombres à virgule au chiffre près (la valeur
//! exacte du double, arrondie au plus proche, à égalité vers le pair).

use super::directive::Flags;

/// Chiffres exacts d'un double au plus : au-delà, son écriture décimale ne contient que des zéros.
const EXACT_DIGITS: u64 = 1100;

/// Travail d'écrire un entier, puis de le compléter par des zéros.
const INTEGER_COST: u64 = 5;
const ZEROS_COST: u64 = 4;
/// Travail d'écrire un nombre à virgule en `%f`, en `%e`, puis en `%g`, qui essaie une écriture avant l'autre.
const FIXED_COST: u64 = 25;
const SCIENTIFIC_COST: u64 = 38;
const GENERAL_COST: u64 = 62;
/// Part de ces travaux qui cherche les chiffres : zéro n'en demande pas.
const DIGITS_COST: u64 = 13;
/// Travail d'écrire `inf` ou `nan`.
const WORD_COST: u64 = 15;
/// Chiffres demandés auxquels un calcul rapide suffit. Au-delà, chaque chiffre demande un calcul sur tout le nombre.
const QUICK_DIGITS: u64 = 17;
/// Travail de préparer ce long calcul.
const SLOW_COST: u64 = 8;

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

/// Travail de [`integer`], sans compter la longueur du résultat.
pub(super) fn cost_of_integer(flags: Flags, precision: Option<u64>) -> u64 {
    if precision.is_some_and(|digits| digits > 0) || flags.has_zeros {
        INTEGER_COST + ZEROS_COST
    } else {
        INTEGER_COST
    }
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

/// Travail de [`float`], sans compter la longueur du résultat.
pub(super) fn cost_of_float(conversion: char, number: f64, precision: Option<u64>) -> u64 {
    if !number.is_finite() {
        return WORD_COST;
    }
    let digits = precision.unwrap_or(6).min(EXACT_DIGITS) + 1;
    let size = Size::of(number.abs());
    let cost = match conversion.to_ascii_lowercase() {
        'f' => FIXED_COST + size.cost_of_digits(size.fixed_digits(digits)),
        'e' => SCIENTIFIC_COST + size.cost_of_digits(digits),
        _ => {
            // La seconde écriture ne sert qu'aux nombres ni trop grands ni trop petits.
            let most = if size.is_large { digits } else { 5 };
            let writings = if size.exponent < most { 2 } else { 1 };
            // Des zéros inutiles sont ensuite retirés un à un.
            GENERAL_COST + writings * size.cost_of_digits(digits) + digits / 2
        }
    };
    if number == 0.0 {
        cost - DIGITS_COST
    } else {
        cost
    }
}

/// Ce qui fait la longueur du calcul d'un nombre positif.
struct Size {
    /// Chiffres avant la virgule, ou zéros après elle.
    exponent: u64,
    is_large: bool,
    /// Chiffres de son écriture exacte, sans les zéros du début.
    exact: u64,
}

impl Size {
    fn of(magnitude: f64) -> Self {
        if magnitude == 0.0 {
            return Self {
                exponent: 0,
                is_large: true,
                exact: 0,
            };
        }
        let logarithm = magnitude.log10();
        let exponent = logarithm.abs() as u64;
        let is_large = logarithm >= 0.0;
        // Une fraction de `n` bits s'écrit avec `n` décimales.
        let bits = magnitude.to_bits();
        let (power, mantissa) = (bits >> 52, bits & ((1 << 52) - 1));
        let mantissa = if power == 0 {
            mantissa
        } else {
            mantissa | 1 << 52
        };
        let decimals = 1075_u64
            .saturating_sub(power.max(1))
            .saturating_sub(u64::from(mantissa.trailing_zeros()));
        let exact = if is_large {
            decimals + exponent + 1
        } else {
            decimals.saturating_sub(exponent)
        };
        Self {
            exponent,
            is_large,
            exact,
        }
    }

    /// Chiffres de `%f`, dont `decimals` après la virgule.
    fn fixed_digits(&self, decimals: u64) -> u64 {
        if self.is_large {
            decimals + self.exponent
        } else {
            decimals.saturating_sub(self.exponent)
        }
    }

    fn cost_of_digits(&self, wanted: u64) -> u64 {
        if wanted <= QUICK_DIGITS || self.exact == 0 {
            0
        } else {
            SLOW_COST + wanted.min(self.exact) * (self.exponent + 50) / 60
        }
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn les_chiffres_exacts_sont_ceux_de_l_ecriture_complete() {
        for number in [
            0.5,
            1.0,
            1.5,
            7.0,
            31.0,
            0.1,
            123_456.789,
            1e10,
            1e15,
            2.5e-7,
            1e-10,
            1e-100,
            1e-300,
            5e-324,
        ] {
            let written = format!("{number:.1100}");
            let written = written.trim_end_matches('0').trim_end_matches('.');
            let digits = written.replace('.', "");
            let expected = digits.trim_start_matches('0').len() as u64;
            let exact = Size::of(number).exact;
            // Le logarithme, arrondi, peut manquer d'un le nombre de zéros.
            assert!(
                exact.abs_diff(expected) <= 1,
                "{number:e} : {exact}, {expected}"
            );
        }
    }

    #[test]
    fn un_nombre_a_virgule_coute_selon_ses_chiffres_exacts() {
        for (conversion, number, precision, expected) in [
            ('f', 1.5, 6, 25),
            ('f', 1.5, 40, 34),
            ('f', 123_456.789, 40, 71),
            ('f', 1e300, 6, 1788),
            ('f', 1e-300, 6, 25),
            ('e', 1e300, 6, 38),
            ('e', 1e300, 40, 285),
            ('g', 1.5, 6, 65),
            ('g', 1e300, 40, 329),
            ('g', 123_456.789, 40, 172),
            ('g', 0.0, 6, 52),
            ('f', f64::INFINITY, 40, 15),
        ] {
            let cost = cost_of_float(conversion, number, Some(precision));
            assert_eq!(cost, expected, "%.{precision}{conversion} {number:e}");
        }
    }
}
