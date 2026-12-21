use super::bracket::Bracket;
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
        let characters: Vec<(char, bool)> = text.characters().collect();
        let mut elements = Vec::new();
        let mut rest = characters.as_slice();
        while let [first, after @ ..] = rest {
            rest = after;
            match first {
                // Plusieurs `*` de suite valent un seul.
                ('*', false) if elements.last() == Some(&Element::AnyText) => {}
                ('*', false) => elements.push(Element::AnyText),
                ('?', false) => elements.push(Element::AnyCharacter),
                ('[', false) if let Some((bracket, after)) = Bracket::parse(after) => {
                    elements.push(Element::OneOf(bracket));
                    rest = after;
                }
                (character, _) => elements.push(Element::Character(*character)),
            }
        }
        Self { elements }
    }

    /// Vrai si le motif correspond à tout `text`.
    pub(crate) fn matches(&self, text: &str) -> bool {
        let characters: Vec<char> = text.chars().collect();
        self.matches_within(&characters, || true) == Some(true)
    }

    /// Comme `matches`, en appelant `proceed` avant chaque comparaison ; `None` s'il demande l'arrêt.
    ///
    /// Après un échec, seule la dernière `*` rencontrée est allongée : aucune explosion possible.
    pub(super) fn matches_within(
        &self,
        text: &[char],
        mut proceed: impl FnMut() -> bool,
    ) -> Option<bool> {
        let mut element = 0;
        let mut position = 0;
        // Élément qui suit la dernière `*`, et fin du texte qu'elle couvre.
        let mut retry = None;
        while let Some(&character) = text.get(position) {
            if !proceed() {
                return None;
            }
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
                        return Some(false);
                    };
                    *covered += 1;
                    element = *after_star;
                    position = *covered;
                }
            }
        }
        let mut unused = self.elements.iter().skip(element);
        Some(unused.all(|left| *left == Element::AnyText))
    }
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
