use super::pattern::Pattern;
use super::pattern_text::PatternText;
use crate::shell::limit::LimitExceeded;

/// Caractères d'une valeur, et d'un motif, quand chaque position doit être essayée.
const MAX_VALUE_LENGTH: usize = 4096;
/// Comparaisons de caractères de toute une ligne tapée.
const MAX_STEPS: usize = 16 * 1024 * 1024;

const VALUE_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre de caractères d'une valeur filtrée par ${…#…} ou ${…%…}",
    MAX_VALUE_LENGTH,
);
const STEP_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne",
    MAX_STEPS,
);

/// Retrait du début ou de la fin d'une valeur qui correspond à un motif.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Removal {
    /// `${X#motif}`
    ShortestPrefix,
    /// `${X##motif}`
    LongestPrefix,
    /// `${X%motif}`
    ShortestSuffix,
    /// `${X%%motif}`
    LongestSuffix,
}

/// Comparaisons déjà faites pour la ligne tapée en cours, toutes commandes comprises.
#[derive(Debug, Default)]
pub(crate) struct PatternWork {
    steps: usize,
}

impl PatternWork {
    /// Compte une comparaison ; faux quand il n'en reste plus.
    fn spend_step(&mut self) -> bool {
        self.steps += 1;
        self.steps <= MAX_STEPS
    }
}

impl Removal {
    /// Ce qui reste de `value`, entière si rien ne correspond. Les motifs courants (`*.txt`, `abc*`, sans joker)
    /// prennent un temps proportionnel à la valeur ; les autres essaient chaque position, dans les limites.
    pub(crate) fn apply<'v>(
        self,
        value: &'v str,
        pattern: &PatternText,
        work: &mut PatternWork,
    ) -> Result<&'v str, LimitExceeded> {
        if let Some(simple) = SimplePattern::read(pattern) {
            return Ok(simple.remove(self, value).unwrap_or(value));
        }
        let is_value_too_long = value.chars().nth(MAX_VALUE_LENGTH).is_some();
        if is_value_too_long || pattern.characters().nth(MAX_VALUE_LENGTH).is_some() {
            return Err(VALUE_LIMIT);
        }
        let rest = self.try_each_position(value, &Pattern::compile(pattern), work)?;
        Ok(rest.unwrap_or(value))
    }

    /// Essaie toutes les coupures de `value`, la plus courte ou la plus longue en premier.
    fn try_each_position<'v>(
        self,
        value: &'v str,
        pattern: &Pattern,
        work: &mut PatternWork,
    ) -> Result<Option<&'v str>, LimitExceeded> {
        let characters: Vec<char> = value.chars().collect();
        // Chaque coupure, en caractères et en octets.
        let ends = value.char_indices().map(|(end, _)| end);
        let mut cuts: Vec<(usize, usize)> = ends.chain([value.len()]).enumerate().collect();
        if matches!(self, Self::LongestPrefix | Self::ShortestSuffix) {
            cuts.reverse();
        }
        for (index, position) in cuts {
            let (before, after) = characters.split_at(index);
            let (tried, rest) = match self {
                Self::ShortestPrefix | Self::LongestPrefix => (before, &value[position..]),
                Self::ShortestSuffix | Self::LongestSuffix => (after, &value[..position]),
            };
            let is_match = pattern.matches_within(tried, || work.spend_step());
            if is_match.ok_or(STEP_LIMIT)? {
                return Ok(Some(rest));
            }
        }
        Ok(None)
    }
}

/// Motif sans joker, ou dont le seul joker est une `*` à un bout.
enum SimplePattern {
    /// `texte`
    Text(String),
    /// `*texte`
    AnyThenText(String),
    /// `texte*`
    TextThenAny(String),
}

impl SimplePattern {
    fn read(pattern: &PatternText) -> Option<Self> {
        let mut wildcards = pattern.wildcards();
        let first = wildcards.next();
        if wildcards.next().is_some() {
            return None;
        }
        let mut text = pattern.text();
        match first {
            None => Some(Self::Text(text)),
            Some((0, '*')) => {
                text.remove(0);
                Some(Self::AnyThenText(text))
            }
            Some((position, '*')) if position + 1 == text.len() => {
                text.pop();
                Some(Self::TextThenAny(text))
            }
            Some(_) => None,
        }
    }

    /// Ce qui reste de `value` ; `None` si rien ne correspond.
    fn remove<'v>(&self, removal: Removal, value: &'v str) -> Option<&'v str> {
        use Removal::{LongestPrefix, LongestSuffix, ShortestPrefix, ShortestSuffix};

        let before = |position: usize| &value[..position];
        match (self, removal) {
            (Self::Text(text), ShortestPrefix | LongestPrefix)
            | (Self::TextThenAny(text), ShortestPrefix) => value.strip_prefix(text),
            (Self::Text(text), ShortestSuffix | LongestSuffix)
            | (Self::AnyThenText(text), ShortestSuffix) => value.strip_suffix(text),
            (Self::TextThenAny(text), LongestPrefix) => value.starts_with(text).then_some(""),
            (Self::AnyThenText(text), LongestSuffix) => value.ends_with(text).then_some(""),
            (Self::AnyThenText(text), ShortestPrefix) => {
                value.split_once(text).map(|(_, after)| after)
            }
            (Self::AnyThenText(text), LongestPrefix) => {
                value.rsplit_once(text).map(|(_, after)| after)
            }
            (Self::TextThenAny(text), ShortestSuffix) => value.rfind(text).map(before),
            (Self::TextThenAny(text), LongestSuffix) => value.find(text).map(before),
        }
    }
}
