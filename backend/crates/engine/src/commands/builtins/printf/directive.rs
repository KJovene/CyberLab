//! Directive `%…` d'un modèle de `printf`.

use crate::limits::MAX_OUTPUT_LENGTH;

/// Conversions reconnues.
const CONVERSIONS: &str = "diouxXcsbfFeEgG%";

/// Largeur ou précision : écrite, ou prise dans l'argument suivant (`*`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Size {
    Written(u64),
    FromArgument,
}

/// Options d'une directive.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Flags {
    /// `-` : aligné à gauche.
    pub(super) is_left: bool,
    /// `+` : signe toujours écrit.
    pub(super) has_plus: bool,
    /// ` ` : une espace à la place d'un signe plus.
    pub(super) has_space: bool,
    /// `#` : forme alternative.
    pub(super) is_alternate: bool,
    /// `0` : zéros devant.
    pub(super) has_zeros: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Directive {
    pub(super) flags: Flags,
    pub(super) width: Option<Size>,
    pub(super) precision: Option<Size>,
    pub(super) conversion: char,
}

impl Directive {
    /// Lit la directive qui suit un `%` ; `None` si elle est invalide. Rend aussi ce qui la suit.
    pub(super) fn read(text: &str) -> (Option<Self>, &str) {
        let mut flags = Flags::default();
        let mut length = 0;
        for flag in text.bytes() {
            match flag {
                b'-' => flags.is_left = true,
                b'+' => flags.has_plus = true,
                b' ' => flags.has_space = true,
                b'#' => flags.is_alternate = true,
                b'0' => flags.has_zeros = true,
                _ => break,
            }
            length += 1;
        }
        let (width, mut rest) = size(&text[length..], false);
        let mut precision = None;
        if let Some(after) = rest.strip_prefix('.') {
            (precision, rest) = size(after, true);
        }
        let Some(conversion) = rest.chars().next().filter(|c| CONVERSIONS.contains(*c)) else {
            return (None, rest);
        };
        let directive = Self {
            flags,
            width,
            precision,
            conversion,
        };
        (Some(directive), &rest[1..])
    }
}

/// `*` ou des chiffres ; une précision sans chiffres vaut zéro.
fn size(text: &str, is_precision: bool) -> (Option<Size>, &str) {
    if let Some(rest) = text.strip_prefix('*') {
        return (Some(Size::FromArgument), rest);
    }
    let mut size = 0;
    let mut length = 0;
    for digit in text.bytes().take_while(u8::is_ascii_digit) {
        // Une largeur démesurée sera ramenée à la taille de la sortie.
        if size <= MAX_OUTPUT_LENGTH {
            size = size * 10 + u64::from(digit - b'0');
        }
        length += 1;
    }
    let is_written = is_precision || length > 0;
    (is_written.then_some(Size::Written(size)), &text[length..])
}
