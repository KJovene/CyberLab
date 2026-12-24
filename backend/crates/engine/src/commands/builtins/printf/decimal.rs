//! Nombre à virgule écrit en décimal : `12`, `1.`, `.5`, `1.5e-3`.

use crate::limits::cost;
use crate::text::{digits_length, parse_digits, without_leading_zeros};

/// Chiffres qui tiennent toujours dans 64 bits. S'il y en a plus, ces premiers chiffres suffisent presque toujours : le
/// nombre n'est relu en entier que s'il tombe entre deux valeurs représentables.
const KEPT_DIGITS: usize = 19;
/// Octets d'un tel nombre, avec sa virgule et un exposant ordinaire : il est calculé tel quel.
const SHORT_LENGTH: usize = KEPT_DIGITS + 5;
/// Exposant qu'aucun nombre de chiffres ne compense : au-delà, la valeur est nulle ou infinie.
const HUGE_EXPONENT: i64 = 1 << 40;
/// Travail de calculer un long nombre à partir de ses premiers chiffres.
const LONG_COST: u64 = 25;
/// Travail de le calculer à partir de tous, en plus de chacun d'eux et de son exposant.
const EXACT_COST: u64 = 20;

/// Nombre écrit en décimal, sans son signe.
pub(super) struct Decimal<'t> {
    text: &'t str,
    whole: &'t str,
    fraction: &'t str,
    /// Ce qui suit `e`, vide s'il n'y en a pas.
    exponent: &'t str,
}

/// Premiers chiffres d'un nombre, sans les zéros qui le commencent : il vaut ces chiffres × 10^`exponent`, ou un peu plus.
struct FirstDigits {
    /// Écrits à la suite d'un zéro, qui reçoit la retenue quand le dernier augmente.
    digits: [u8; KEPT_DIGITS + 1],
    exponent: i64,
    is_complete: bool,
}

impl<'t> Decimal<'t> {
    /// `None` pour un autre texte, lu jusqu'au premier caractère interdit. Ajoute à `work` le travail de lire.
    pub(super) fn read(text: &'t str, work: &mut u64) -> Option<Self> {
        let (whole, rest) = text.split_at(digits_length(text));
        let (fraction, rest) = match rest.strip_prefix('.') {
            Some(rest) => rest.split_at(digits_length(rest)),
            None => ("", rest),
        };
        let mantissa = whole.len() + fraction.len();
        *work += cost::scanned(mantissa);
        if mantissa == 0 {
            return None;
        }
        let exponent = match rest.strip_prefix(['e', 'E']) {
            Some(exponent) => {
                let digits = unsigned(exponent);
                let length = digits_length(digits);
                *work += cost::scanned(length);
                (length > 0 && length == digits.len()).then_some(exponent)?
            }
            None if rest.is_empty() => "",
            None => return None,
        };
        Some(Self {
            text,
            whole,
            fraction,
            exponent,
        })
    }

    /// La valeur représentable la plus proche. Ajoute à `work` le travail de la calculer.
    pub(super) fn value(&self, work: &mut u64) -> f64 {
        let digits = self.whole.len() + self.fraction.len();
        if digits <= KEPT_DIGITS && self.text.len() <= SHORT_LENGTH {
            return parse(self.text);
        }
        *work += LONG_COST;
        let first = self.first_digits(work);
        let value = first.value();
        if first.is_complete || value == first.next().value() {
            return value;
        }
        *work += cost_of_exact_value(digits, first.exponent);
        parse(self.text)
    }

    fn first_digits(&self, work: &mut u64) -> FirstDigits {
        let whole = without_leading_zeros(self.whole);
        let fraction = if whole.is_empty() {
            without_leading_zeros(self.fraction)
        } else {
            self.fraction
        };
        let length = whole.len() + fraction.len();
        let zeros = self.whole.len() + self.fraction.len() - length;
        *work += cost::scanned(zeros);
        let mut digits = [b'0'; KEPT_DIGITS + 1];
        let read = length.min(KEPT_DIGITS);
        let kept = whole.bytes().chain(fraction.bytes());
        for (place, digit) in digits[KEPT_DIGITS + 1 - read..].iter_mut().zip(kept) {
            *place = digit;
        }
        let unread = length - read;
        FirstDigits {
            digits,
            exponent: self.written_exponent(work) - self.fraction.len() as i64 + unread as i64,
            is_complete: unread == 0,
        }
    }

    fn written_exponent(&self, work: &mut u64) -> i64 {
        let digits = unsigned(self.exponent);
        if digits.is_empty() {
            return 0;
        }
        *work += 2 * cost::scanned(digits.len());
        let exponent = parse_digits::<i64>(digits).unwrap_or(HUGE_EXPONENT);
        let exponent = exponent.min(HUGE_EXPONENT);
        if self.exponent.starts_with('-') {
            -exponent
        } else {
            exponent
        }
    }
}

impl FirstDigits {
    /// Les mêmes, plus un au dernier.
    fn next(&self) -> Self {
        let mut digits = self.digits;
        for digit in digits.iter_mut().rev() {
            if *digit < b'9' {
                *digit += 1;
                break;
            }
            *digit = b'0';
        }
        Self { digits, ..*self }
    }

    fn value(&self) -> f64 {
        let mut text = String::with_capacity(self.digits.len() + 22);
        text.push_str(str::from_utf8(&self.digits).unwrap_or_default());
        text.push('e');
        text.push_str(&self.exponent.to_string());
        parse(&text)
    }
}

/// Sans le signe.
fn unsigned(exponent: &str) -> &str {
    exponent.strip_prefix(['+', '-']).unwrap_or(exponent)
}

fn parse(text: &str) -> f64 {
    text.parse().unwrap_or(f64::NAN)
}

/// Travail de calculer la valeur d'un nombre qui tombe entre deux valeurs représentables, chiffre par chiffre : il est
/// divisé, ou bien multiplié, jusqu'à ce que son exposant soit nul.
fn cost_of_exact_value(digits: usize, exponent: i64) -> u64 {
    let steps = exponent.unsigned_abs().min(400);
    let steps = if exponent > 0 {
        3 * steps
    } else {
        steps * 4 / 3
    };
    EXACT_COST + cost::searched(digits) + cost::checked(digits) + steps
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> (Option<f64>, u64) {
        let mut work = 0;
        let decimal = Decimal::read(text, &mut work);
        (decimal.map(|decimal| decimal.value(&mut work)), work)
    }

    /// La bibliothèque de Rust arrondit au plus proche, comme la référence.
    #[test]
    fn la_valeur_est_celle_du_texte_entier() {
        let zeros = "0".repeat(400);
        let mut texts: Vec<String> = [
            "0",
            "0.0000000000000000000000",
            "00000000000000000000000001",
            "1.",
            ".5",
            "1e400",
            "1e-400",
            "1e99999999999999999999999",
            "0e99999999999999999999999",
            "1e-0000000000000000000000000000001",
            "17976931348623157081452742373170435e274",
            "179769313486231580793728971405303415079934132710037826936e252",
            "2.4703282292062327208299e-324",
            "2.4703282292062328e-324000000000000000",
            "4503599627370496.500000000000000000000",
            "4503599627370497.500000000000000000000",
            "9007199254740993.000000000000000000001",
            "9999999999999999999999999999999999999",
            "1.2345000000000000451097176e-300",
            "3.3001114813966062918273912e-320",
            "7.7000000000000001068832722e300",
            "1.1000000000000000340581795e-150",
        ]
        .map(str::to_owned)
        .to_vec();
        texts.push(format!("{zeros}1.5"));
        texts.push(format!("0.{zeros}15e400"));
        texts.push(format!("15{zeros}e-400"));
        texts.push(format!("9007199254740993.{zeros}1"));
        texts.push(format!("9007199254740993.{zeros}"));
        let mut random = 1_u64;
        let mut next = |most: u64| {
            random = random.wrapping_mul(6_364_136_223_846_793_005) + 1;
            (random >> 33) % most
        };
        for _ in 0..20_000 {
            let mut digits = |most| {
                let length = next(most);
                (0..length)
                    .map(|_| next(10).to_string())
                    .collect::<String>()
            };
            let (whole, fraction) = (digits(25), digits(40));
            texts.push(format!("1{whole}.{fraction}e{}", next(700) as i64 - 350));
        }
        for text in texts {
            let expected: f64 = text.parse().unwrap();
            let value = read(&text).0.unwrap();
            assert_eq!(value.to_bits(), expected.to_bits(), "{text}");
        }
    }

    #[test]
    fn un_autre_texte_est_refuse() {
        for text in ["", ".", "e5", "1e", "1e+", "1x", "1.5.", "1e5.", "é"] {
            assert_eq!(read(text).0, None, "{text}");
        }
    }

    /// Seul un nombre qui tombe entre deux valeurs demande un long calcul.
    #[test]
    fn un_nombre_ne_coute_que_ce_qui_en_est_lu() {
        let long = |digit: &str| digit.repeat(800_000);
        for (text, expected) in [
            ("1.5".to_owned(), 0),
            ("1.2345678901234567890123456e-300".to_owned(), LONG_COST),
            (
                "1.2345000000000000451097176e-300".to_owned(),
                LONG_COST + EXACT_COST + 1 + 1 + 424,
            ),
            (long("1"), 10_000 + LONG_COST),
            (long("0"), 20_000 + LONG_COST),
            (format!(".{}", long("0")), 20_000 + LONG_COST),
            (format!("1e{}", long("1")), 30_000 + LONG_COST),
            (format!("{}x", long("1")), 10_000),
            (format!("x{}", long("1")), 0),
        ] {
            assert_eq!(read(&text).1, expected, "{}", &text[..2]);
        }
    }
}
