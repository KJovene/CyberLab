use std::str::Chars;

use crate::limits::cost;

/// Écritures où une barre oblique inverse annonce un caractère spécial, chacune avec ses règles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EscapeStyle {
    /// `$'…'` : aussi `\'`, `\"`, `\?`, octal `\nnn` et `\cX`.
    AnsiQuotes,
    /// `echo -e` et `%b` de `printf` : octal `\0nnn`, et `\c` arrête toute la sortie.
    Echo,
    /// Format de `printf` : aussi `\"` et octal `\nnn`.
    PrintfFormat,
}

/// Travail de décoder une séquence.
const ESCAPE_COST: u64 = 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Decoded {
    pub(crate) text: String,
    /// `\c` rencontré : rien ne doit être affiché après `text`.
    pub(crate) stops_output: bool,
}

impl EscapeStyle {
    /// Travail de décoder `text` : ce qui sépare les séquences est recopié d'un bloc.
    pub(crate) fn cost_of_decoding(text: &str) -> u64 {
        cost::searched(text.len()) + cost::count(text, b'\\') * ESCAPE_COST
    }

    pub(crate) fn decode(self, text: &str) -> Decoded {
        let mut decoded = String::with_capacity(text.len());
        let mut rest = text;
        while let Some((before, escape)) = rest.split_once('\\') {
            decoded.push_str(before);
            let mut characters = escape.chars();
            match characters.next() {
                Some('c') if self == Self::Echo => {
                    return Decoded {
                        text: decoded,
                        stops_output: true,
                    };
                }
                Some(escaped) => match self.special(escaped, &mut characters) {
                    Some(special) => decoded.push(special),
                    None => decoded.extend(['\\', escaped]),
                },
                None => decoded.push('\\'),
            }
            rest = characters.as_str();
        }
        decoded.push_str(rest);
        Decoded {
            text: decoded,
            stops_output: false,
        }
    }

    /// Caractère annoncé par `\` et `escaped`, dont les chiffres éventuels sont lus ; `None` si la séquence n'en
    /// est pas une.
    fn special(self, escaped: char, following: &mut Chars<'_>) -> Option<char> {
        let special = match escaped {
            'a' => '\u{7}',
            'b' => '\u{8}',
            'e' | 'E' => '\u{1b}',
            'f' => '\u{c}',
            'n' => '\n',
            'r' => '\r',
            't' => '\t',
            'v' => '\u{b}',
            '\\' => '\\',
            '\'' | '?' if self == Self::AnsiQuotes => escaped,
            '"' if self != Self::Echo => '"',
            'c' if self == Self::AnsiQuotes => control(following.next()?),
            '0' if self == Self::Echo => byte(read_digits(following, 8, 3).unwrap_or(0)),
            '0'..='7' if self != Self::Echo => {
                let first = escaped.to_digit(8)?;
                let others = std::iter::from_fn(|| next_digit(following, 8)).take(2);
                byte(others.fold(first, |value, digit| value * 8 + digit))
            }
            'x' => byte(read_digits(following, 16, 2)?),
            'u' => code_point(read_digits(following, 16, 4)?),
            'U' => code_point(read_digits(following, 16, 8)?),
            _ => return None,
        };
        Some(special)
    }
}

/// `\cX` : Ctrl-X.
fn control(key: char) -> char {
    byte(u32::from(key) & 0x1f)
}

/// Un octet devient le caractère Unicode de même numéro.
fn byte(value: u32) -> char {
    char::from(value.to_le_bytes()[0])
}

fn code_point(value: u32) -> char {
    char::from_u32(value).unwrap_or(char::REPLACEMENT_CHARACTER)
}

/// Nombre d'au plus `most` chiffres (8 au plus) ; `None` s'il n'y en a aucun.
fn read_digits(following: &mut Chars<'_>, radix: u32, most: usize) -> Option<u32> {
    std::iter::from_fn(|| next_digit(following, radix))
        .take(most)
        .reduce(|value, digit| value * radix + digit)
}

fn next_digit(following: &mut Chars<'_>, radix: u32) -> Option<u32> {
    let digit = following.clone().next()?.to_digit(radix)?;
    following.next();
    Some(digit)
}
