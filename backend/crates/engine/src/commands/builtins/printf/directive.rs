//! Directive `%…` d'un modèle de `printf`.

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
    pub(super) fn read(text: &str) -> Option<(Self, &str)> {
        let mut flags = Flags::default();
        let mut rest = text;
        while let Some(flag) = rest.chars().next() {
            match flag {
                '-' => flags.is_left = true,
                '+' => flags.has_plus = true,
                ' ' => flags.has_space = true,
                '#' => flags.is_alternate = true,
                '0' => flags.has_zeros = true,
                _ => break,
            }
            rest = &rest[1..];
        }
        let (width, after) = size(rest, false);
        rest = after;
        let mut precision = None;
        if let Some(after) = rest.strip_prefix('.') {
            (precision, rest) = size(after, true);
        }
        let conversion = rest.chars().next().filter(|c| CONVERSIONS.contains(*c))?;
        let directive = Self {
            flags,
            width,
            precision,
            conversion,
        };
        Some((directive, &rest[1..]))
    }
}

/// `*` ou des chiffres ; une précision sans chiffres vaut zéro.
fn size(text: &str, is_precision: bool) -> (Option<Size>, &str) {
    if let Some(rest) = text.strip_prefix('*') {
        return (Some(Size::FromArgument), rest);
    }
    let rest = text.trim_start_matches(|c: char| c.is_ascii_digit());
    let digits = &text[..text.len() - rest.len()];
    if digits.is_empty() {
        return (is_precision.then_some(Size::Written(0)), rest);
    }
    // Une largeur démesurée sera ramenée à la taille de la sortie.
    (
        Some(Size::Written(digits.parse().unwrap_or(u64::MAX))),
        rest,
    )
}
