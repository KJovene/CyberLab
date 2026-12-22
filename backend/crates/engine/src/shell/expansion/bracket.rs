use super::range_set::RangeSet;
use crate::text::is_white_space;

/// Caractère d'un motif, et s'il est protégé.
pub(super) type PatternCharacter = (char, bool);

const CLOSING: PatternCharacter = (']', false);

/// Ensemble de caractères d'un motif : `[a-z]`, `[!0-9]`, `[[:alpha:]_]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Bracket {
    is_negated: bool,
    ranges: RangeSet<char>,
    /// Sans répétition : douze au plus.
    classes: Vec<Class>,
}

impl Bracket {
    pub(super) fn contains(&self, character: char) -> bool {
        let is_member = self.ranges.contains(character)
            || self.classes.iter().any(|class| class.contains(character));
        is_member != self.is_negated
    }
}

/// Lit les ensembles d'un motif. Chaque caractère n'est examiné que deux fois, même si aucun `[` n'est fermé.
pub(super) struct BracketReader<'t> {
    text: &'t [PatternCharacter],
    /// Pour chaque position : un ensemble dont la lecture y arrive, un élément au moins étant lu, finit par un `]`.
    closes_from: Vec<bool>,
}

impl<'t> BracketReader<'t> {
    /// `count` est appelé pour chaque caractère examiné ; son erreur arrête la lecture.
    pub(super) fn new<E>(
        text: &'t [PatternCharacter],
        count: &mut impl FnMut() -> Result<(), E>,
    ) -> Result<Self, E> {
        let mut closes_from = vec![false; text.len() + 1];
        for position in (0..text.len()).rev() {
            count()?;
            let rest = &text[position..];
            closes_from[position] = rest.first() == Some(&CLOSING)
                || Member::parse(rest).is_some_and(|(_, length)| closes_from[position + length]);
        }
        Ok(Self { text, closes_from })
    }

    /// Ensemble dont le `[` précède `start`, et position qui le suit ; `None` s'il n'est jamais fermé : ce `[` n'est
    /// alors qu'un caractère.
    pub(super) fn read<E>(
        &self,
        start: usize,
        count: &mut impl FnMut() -> Result<(), E>,
    ) -> Result<Option<(Bracket, usize)>, E> {
        let is_negated = matches!(self.text.get(start), Some(('!' | '^', false)));
        let mut position = start + usize::from(is_negated);
        let mut ranges = Vec::new();
        let mut classes = Vec::new();
        // Un `]` en première position fait partie de l'ensemble.
        while let Some((member, length)) = Member::parse(&self.text[position..]) {
            count()?;
            match member {
                Member::Range(first, last) => ranges.push((first, last)),
                Member::Class(class) if classes.contains(&class) => {}
                Member::Class(class) => classes.push(class),
            }
            position += length;
            if !self.closes_from[position] {
                return Ok(None);
            }
            if self.text.get(position) == Some(&CLOSING) {
                let bracket = Bracket {
                    is_negated,
                    ranges: RangeSet::new(ranges),
                    classes,
                };
                return Ok(Some((bracket, position + 1)));
            }
        }
        Ok(None)
    }
}

/// Élément d'un ensemble.
enum Member {
    /// Bornes comprises ; un caractère seul est les deux à la fois.
    Range(char, char),
    Class(Class),
}

impl Member {
    /// Élément qui commence `text`, et sa longueur.
    fn parse(text: &[PatternCharacter]) -> Option<(Self, usize)> {
        if let [('[', false), (':', false), rest @ ..] = text
            && let Some((class, length)) = Class::parse(rest)
        {
            return Some((Self::Class(class), length + 2));
        }
        match text {
            [(first, _), ('-', false), last, ..] if *last != CLOSING => {
                Some((Self::Range(*first, last.0), 3))
            }
            [(character, _), ..] => Some((Self::Range(*character, *character), 1)),
            [] => None,
        }
    }
}

/// `[:nom:]`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Class {
    Alpha,
    Digit,
    Alnum,
    Upper,
    Lower,
    Space,
    Blank,
    Punct,
    HexDigit,
    Print,
    Graph,
    Control,
}

impl Class {
    const NAMES: [(&'static str, Self); 12] = [
        ("alpha", Self::Alpha),
        ("digit", Self::Digit),
        ("alnum", Self::Alnum),
        ("upper", Self::Upper),
        ("lower", Self::Lower),
        ("space", Self::Space),
        ("blank", Self::Blank),
        ("punct", Self::Punct),
        ("xdigit", Self::HexDigit),
        ("print", Self::Print),
        ("graph", Self::Graph),
        ("cntrl", Self::Control),
    ];

    /// Lit `nom:]` au début de `text` : la classe et sa longueur.
    fn parse(text: &[PatternCharacter]) -> Option<(Self, usize)> {
        Self::NAMES.into_iter().find_map(|(name, class)| {
            let written = text.get(..name.len() + 2)?;
            let expected = name.chars().chain([':', ']']);
            let is_named = written.iter().map(|(character, _)| *character).eq(expected);
            is_named.then_some((class, written.len()))
        })
    }

    /// Comme avec `LC_ALL=C` : une lettre accentuée n'est pas `alpha`.
    fn contains(self, character: char) -> bool {
        match self {
            Self::Alpha => character.is_ascii_alphabetic(),
            Self::Digit => character.is_ascii_digit(),
            Self::Alnum => character.is_ascii_alphanumeric(),
            Self::Upper => character.is_ascii_uppercase(),
            Self::Lower => character.is_ascii_lowercase(),
            Self::Space => is_white_space(character),
            Self::Blank => matches!(character, ' ' | '\t'),
            Self::Punct => character.is_ascii_punctuation(),
            Self::HexDigit => character.is_ascii_hexdigit(),
            Self::Print => character == ' ' || Self::Graph.contains(character),
            Self::Graph => character > ' ' && character != '\u{7f}',
            Self::Control => character.is_ascii_control(),
        }
    }
}
