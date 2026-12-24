use super::pattern::{Examination, Pattern};
use super::pattern_text::PatternText;
use crate::limits::{LimitExceeded, cost};
use crate::shell::SharedText;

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

/// Octets d'un motif fait d'une `*` et d'un seul autre caractère, plus rapide à chercher.
const ONE_CHARACTER: usize = 2;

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
}

/// Pas d'un motif, comptés pour la ligne.
struct Steps<'w, 'c, E> {
    work: &'w mut PatternWork,
    checkpoint: &'c Checkpoint<'c, E>,
}

impl<E: From<LimitExceeded>> Examination for Steps<'_, '_, E> {
    type Error = E;

    fn step(&mut self) -> Result<(), E> {
        self.work.steps += 1;
        if self.work.steps > MAX_STEPS {
            return Err(STEP_LIMIT.into());
        }
        if self.work.steps.is_multiple_of(STEPS_PER_CHECK) {
            (self.checkpoint)()?;
        }
        Ok(())
    }
}

impl Removal {
    /// Travail de lire un motif courant, dont les étapes ne sont pas comptées une à une, et de le comparer à un bout de la
    /// valeur s'il n'a pas de joker.
    pub(super) fn cost(self, value: &str, pattern: &PatternText) -> u64 {
        let is_compared = !pattern.has_wildcard() && pattern.size() <= value.len();
        let passes = if is_compared { 5 } else { 1 };
        passes * cost::measured(pattern.size())
    }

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
        if is_value_too_long || pattern.is_longer_than(MAX_VALUE_LENGTH) {
            return Err(VALUE_LIMIT.into());
        }
        let mut steps = Steps { work, checkpoint };
        let compiled = Pattern::compile(pattern, &mut steps)?;
        let rest = self.try_each_position(value, &compiled, &mut steps)?;
        Ok(rest.unwrap_or(value))
    }

    /// Travail d'avoir cherché dans `value` un motif courant qui a un joker : la recherche s'arrête à ce qu'elle trouve.
    pub(super) fn cost_of_search(self, value: &str, pattern: &PatternText, rest: &str) -> u64 {
        let removed = value.len() - rest.len();
        let searched = match self {
            _ if removed == 0 => value.len(),
            Self::ShortestPrefix | Self::ShortestSuffix => removed,
            Self::LongestPrefix | Self::LongestSuffix => rest.len(),
        };
        if pattern.size() > ONE_CHARACTER {
            cost::read(searched)
        } else {
            cost::scanned(searched)
        }
    }

    /// `rest`, ce qui reste de `value`, dont les caractères sont comptés à partir des siens. Ce qui n'a ni blanc ni joker
    /// n'en gagne pas en perdant un bout.
    pub(super) fn shared_rest(self, value: &SharedText, rest: &str) -> SharedText {
        let removed = self.removed(value, rest);
        let characters = if removed.len() < rest.len() {
            value.characters() - removed.chars().count() as u64
        } else {
            rest.chars().count() as u64
        };
        value.part(rest, characters)
    }

    /// Ce qui a été enlevé de `value` pour qu'il en reste `rest`.
    fn removed<'v>(self, value: &'v str, rest: &str) -> &'v str {
        match self {
            Self::ShortestPrefix | Self::LongestPrefix => &value[..value.len() - rest.len()],
            Self::ShortestSuffix | Self::LongestSuffix => &value[rest.len()..],
        }
    }

    /// Essaie toutes les coupures de `value`, la plus courte ou la plus longue en premier.
    fn try_each_position<'v, E: Examination>(
        self,
        value: &'v str,
        pattern: &Pattern,
        steps: &mut E,
    ) -> Result<Option<&'v str>, E::Error> {
        let mut characters = Vec::new();
        // Chaque coupure, en caractères et en octets.
        let mut cuts = Vec::new();
        for (index, (position, character)) in value.char_indices().enumerate() {
            steps.step()?;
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
            if pattern.matches(tried, steps)? {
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
