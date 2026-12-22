use std::convert::Infallible;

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

impl Pattern {
    pub(crate) fn compile(text: &PatternText) -> Self {
        let Ok(pattern) = Self::compile_within(text, &mut uncounted);
        pattern
    }

    /// Vrai si le motif correspond à tout `text`.
    pub(crate) fn matches(&self, text: &str) -> bool {
        let characters: Vec<char> = text.chars().collect();
        let Ok(is_match) = self.matches_within(&characters, &mut uncounted);
        is_match
    }

    /// Comme `compile`, en appelant `count` à chaque caractère examiné ; son erreur arrête tout.
    pub(super) fn compile_within<E>(
        text: &PatternText,
        count: &mut impl FnMut() -> Result<(), E>,
    ) -> Result<Self, E> {
        let characters: Vec<PatternCharacter> = text.characters().collect();
        let brackets = BracketReader::new(&characters, count)?;
        let mut elements = Vec::new();
        let mut position = 0;
        while let Some(&(character, is_protected)) = characters.get(position) {
            position += 1;
            let element = match character {
                '*' if !is_protected => Element::AnyText,
                '?' if !is_protected => Element::AnyCharacter,
                '[' if !is_protected => match brackets.read(position, count)? {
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
                elements.push(element);
            }
        }
        Ok(Self { elements })
    }

    /// Comme `matches`, en appelant `count` avant chaque comparaison ; son erreur arrête tout.
    ///
    /// Après un échec, seule la dernière `*` rencontrée est allongée : aucune explosion possible.
    pub(super) fn matches_within<E>(
        &self,
        text: &[char],
        count: &mut impl FnMut() -> Result<(), E>,
    ) -> Result<bool, E> {
        let mut element = 0;
        let mut position = 0;
        // Élément qui suit la dernière `*`, et fin du texte qu'elle couvre.
        let mut retry = None;
        while let Some(&character) = text.get(position) {
            count()?;
            match self.elements.get(element) {
                Some(Element::AnyText) => {
                    element += 1;
                    retry = Some((element, position));
                }
                Some(other) if other.accepts(character) => {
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

/// Compteur d'un motif dont le travail n'est pas limité ici.
fn uncounted() -> Result<(), Infallible> {
    Ok(())
}

impl Element {
    fn accepts(&self, character: char) -> bool {
        match self {
            Self::AnyText | Self::AnyCharacter => true,
            Self::Character(expected) => *expected == character,
            Self::OneOf(bracket) => bracket.contains(character),
        }
    }
}
