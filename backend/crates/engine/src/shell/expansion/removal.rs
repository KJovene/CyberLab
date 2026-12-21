use super::pattern::Pattern;
use super::pattern_text::PatternText;
use crate::shell::limit::LimitExceeded;

/// Caractères d'une valeur, et d'un motif, quand chaque position doit être essayée.
const MAX_VALUE_LENGTH: usize = 4096;
/// Travail de toute une ligne tapée.
const MAX_STEPS: u64 = 16 * 1024 * 1024;

/// Travail entre deux passages par le point de contrôle : une fraction de milliseconde.
const STEPS_PER_CHECK: u64 = 4096;

const VALUE_LIMIT: LimitExceeded = LimitExceeded::new(
    "nombre de caractères d'une valeur filtrée par ${…#…} ou ${…%…}",
    MAX_VALUE_LENGTH as u64,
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

/// Appelé de temps en temps pendant un long calcul, qui s'arrête avec son erreur : budget d'un rejeu épuisé.
pub(crate) type Checkpoint<'c, E> = dyn Fn() -> Result<(), E> + 'c;

/// Travail déjà fait pour la ligne tapée en cours, toutes commandes comprises : caractères lus dans les valeurs et
/// les motifs, et comparaisons.
#[derive(Debug, Default)]
pub(crate) struct PatternWork {
    steps: u64,
}

impl PatternWork {
    #[cfg(test)]
    pub(super) fn steps(&self) -> u64 {
        self.steps
    }

    fn spend<E: From<LimitExceeded>>(
        &mut self,
        steps: u64,
        checkpoint: &Checkpoint<'_, E>,
    ) -> Result<(), E> {
        let previous = self.steps;
        self.steps += steps;
        if self.steps > MAX_STEPS {
            return Err(STEP_LIMIT.into());
        }
        if previous / STEPS_PER_CHECK != self.steps / STEPS_PER_CHECK {
            checkpoint()?;
        }
        Ok(())
    }
}

impl Removal {
    /// Ce qui reste de `value`, entière si rien ne correspond. Les motifs courants (`*.txt`, `abc*`, sans joker)
    /// prennent un temps proportionnel à la valeur ; les autres essaient chaque position, dans les limites, et
    /// `checkpoint` peut les arrêter.
    pub(crate) fn apply<'v, E: From<LimitExceeded>>(
        self,
        value: &'v str,
        pattern: &PatternText,
        work: &mut PatternWork,
        checkpoint: &Checkpoint<'_, E>,
    ) -> Result<&'v str, E> {
        if let Some(simple) = SimplePattern::read(pattern) {
            return Ok(simple.remove(self, value).unwrap_or(value));
        }
        let is_value_too_long = value.chars().nth(MAX_VALUE_LENGTH).is_some();
        if is_value_too_long || pattern.characters().nth(MAX_VALUE_LENGTH).is_some() {
            return Err(VALUE_LIMIT.into());
        }
        let mut count = || work.spend(1, checkpoint);
        let compiled = Pattern::compile_within(pattern, &mut count)?;
        let rest = self.try_each_position(value, &compiled, &mut count)?;
        Ok(rest.unwrap_or(value))
    }

    /// Essaie toutes les coupures de `value`, la plus courte ou la plus longue en premier. `count` est appelé pour
    /// chaque caractère lu et chaque comparaison.
    fn try_each_position<'v, E>(
        self,
        value: &'v str,
        pattern: &Pattern,
        count: &mut impl FnMut() -> Result<(), E>,
    ) -> Result<Option<&'v str>, E> {
        let mut characters = Vec::new();
        // Chaque coupure, en caractères et en octets.
        let mut cuts = Vec::new();
        for (index, (position, character)) in value.char_indices().enumerate() {
            count()?;
            characters.push(character);
            cuts.push((index, position));
        }
        cuts.push((characters.len(), value.len()));
        if matches!(self, Self::LongestPrefix | Self::ShortestSuffix) {
            cuts.reverse();
        }
        for (index, position) in cuts {
            let (before, after) = characters.split_at(index);
            let (tried, rest) = match self {
                Self::ShortestPrefix | Self::LongestPrefix => (before, &value[position..]),
                Self::ShortestSuffix | Self::LongestSuffix => (after, &value[..position]),
            };
            if pattern.matches_within(tried, count)? {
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
