use super::bracket::{Bracket, BracketReader, PatternCharacter};
use super::pattern_text::PatternText;

/// Motif de noms ou de textes : `*`, `?` et `[…]`, prêt à être comparé.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Pattern {
    elements: Vec<Element>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Element {
    /// `*`
    AnyText,
    /// `?`
    AnyCharacter,
    Character(char),
    OneOf(Bracket),
}

/// Ce qui compte les examens d'un motif, et peut les arrêter.
pub(super) trait Examination {
    type Error;

    /// Appelé à chaque caractère examiné et avant chaque comparaison, comme la référence les compte.
    fn step(&mut self) -> Result<(), Self::Error>;

    /// Note un travail que la référence ne compte pas, en comparaisons d'un caractère.
    fn note(&mut self, _comparisons: u64) {}
}

/// Travail de relire un caractère du motif, puis d'en garder un élément, en comparaisons d'un caractère.
const READ_COST: u64 = 1;
const ELEMENT_COST: u64 = 3;

impl Pattern {
    pub(super) fn compile<E: Examination>(
        text: &PatternText,
        examination: &mut E,
    ) -> Result<Self, E::Error> {
        let mut characters: Vec<PatternCharacter> = Vec::with_capacity(text.size());
        characters.extend(text.characters());
        examination.note(characters.len() as u64 * READ_COST);
        let brackets = BracketReader::new(&characters, examination)?;
        let mut elements = Vec::with_capacity(characters.len());
        let mut position = 0;
        while let Some(&(character, is_protected)) = characters.get(position) {
            position += 1;
            let element = match character {
                '*' if !is_protected => Element::AnyText,
                '?' if !is_protected => Element::AnyCharacter,
                '[' if !is_protected => match brackets.read(position, examination)? {
                    Some((bracket, next)) => {
                        position = next;
                        Element::OneOf(bracket)
                    }
                    None => Element::Character('['),
                },
                _ => Element::Character(character),
            };
            // Plusieurs `*` de suite valent une seule.
            if element != Element::AnyText || elements.last() != Some(&Element::AnyText) {
                examination.note(ELEMENT_COST);
                elements.push(element);
            }
        }
        Ok(Self { elements })
    }

    /// Vrai si le motif correspond à tout `text`.
    ///
    /// Après un échec, seule la dernière `*` rencontrée est allongée : aucune explosion possible.
    pub(super) fn matches<E: Examination>(
        &self,
        text: &[char],
        examination: &mut E,
    ) -> Result<bool, E::Error> {
        let mut element = 0;
        let mut position = 0;
        // Élément qui suit la dernière `*`, et fin du texte qu'elle couvre.
        let mut retry = None;
        while let Some(&character) = text.get(position) {
            examination.step()?;
            match self.elements.get(element) {
                Some(Element::AnyText) => {
                    element += 1;
                    retry = Some((element, position));
                }
                Some(other) if other.accepts(character, examination) => {
                    element += 1;
                    position += 1;
                }
                _ => {
                    let Some((after_star, covered)) = &mut retry else {
                        return Ok(false);
                    };
                    *covered += 1;
                    element = *after_star;
                    position = *covered;
                }
            }
        }
        let mut unused = self.elements.iter().skip(element);
        Ok(unused.all(|left| *left == Element::AnyText))
    }
}

impl Element {
    fn accepts(&self, character: char, examination: &mut impl Examination) -> bool {
        match self {
            Self::AnyText | Self::AnyCharacter => true,
            Self::Character(expected) => *expected == character,
            Self::OneOf(bracket) => bracket.contains(character, examination),
        }
    }
}
