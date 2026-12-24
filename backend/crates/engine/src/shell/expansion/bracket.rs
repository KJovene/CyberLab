use super::pattern::Examination;
use super::range_set::RangeSet;
use crate::text::is_white_space;

/// Caractère d'un motif, et s'il est protégé.
pub(super) type PatternCharacter = (char, bool);

const OPENING: PatternCharacter = ('[', false);
const CLOSING: PatternCharacter = (']', false);
/// Lettres du plus long nom de classe.
const MAX_CLASS_NAME: usize = 6;
/// Caractères ASCII.
const ASCII: u8 = 128;

/// Ensemble de caractères d'un motif : `[a-z]`, `[!0-9]`, `[[:alpha:]_]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Bracket {
    is_negated: bool,
    /// Un bit par caractère ASCII de l'ensemble : une comparaison n'y dépend pas du nombre d'éléments.
    ascii: u128,
    /// Les autres caractères.
    ranges: RangeSet<char>,
    has_white_spaces: bool,
    has_visible: bool,
}

impl Bracket {
    pub(super) fn contains(&self, character: char, examination: &mut impl Examination) -> bool {
        let is_member = if character.is_ascii() {
            self.ascii & bit(character) != 0
        } else {
            examination.note(self.ranges.comparisons());
            self.has_visible
                || self.ranges.contains(character)
                || self.has_white_spaces && is_white_space(character)
        };
        is_member != self.is_negated
    }

    fn add(&mut self, class: Class) {
        self.ascii |= class.ascii();
        self.has_white_spaces |= class == Class::Space;
        self.has_visible |= matches!(class, Class::Print | Class::Graph);
    }
}

/// Bit d'un caractère ASCII.
const fn bit(character: char) -> u128 {
    1 << (character as u32)
}

/// Bits des caractères ASCII compris entre deux bornes.
fn ascii_between(first: char, last: char) -> u128 {
    if first > last || !first.is_ascii() {
        return 0;
    }
    let up_to = |character: char| (bit(character) - 1) | bit(character);
    let until_last = if last.is_ascii() {
        up_to(last)
    } else {
        u128::MAX
    };
    until_last & !(bit(first) - 1)
}

/// Travail de garder un élément d'un ensemble, de lire l'ensemble et une classe, puis de préparer ses intervalles, en
/// comparaisons d'un caractère.
const MEMBER_COST: u64 = 2;
const BRACKET_COST: u64 = 12;
const CLASS_COST: u64 = 40;
const RANGES_COST: u64 = 22;

/// Lit les ensembles d'un motif. Chaque caractère n'est examiné que deux fois, même si aucun `[` n'est fermé.
pub(super) struct BracketReader<'t> {
    text: &'t [PatternCharacter],
    /// Pour chaque position : un ensemble dont la lecture y arrive, un élément au moins étant lu, finit par un `]`.
    closes_from: Vec<bool>,
}

impl<'t> BracketReader<'t> {
    pub(super) fn new<E: Examination>(
        text: &'t [PatternCharacter],
        examination: &mut E,
    ) -> Result<Self, E::Error> {
        let mut closes_from = vec![false; text.len() + 1];
        let opening = text.iter().position(|character| *character == OPENING);
        let first = opening.unwrap_or(text.len());
        for position in (0..text.len()).rev() {
            examination.step()?;
            if position <= first {
                // Aucun ensemble ne se lit d'ici.
                continue;
            }
            let rest = &text[position..];
            closes_from[position] = rest.first() == Some(&CLOSING)
                || Member::parse(rest).is_some_and(|(_, length)| closes_from[position + length]);
        }
        Ok(Self { text, closes_from })
    }

    /// Ensemble dont le `[` précède `start`, et position qui le suit ; `None` s'il n'est jamais fermé : ce `[` n'est
    /// alors qu'un caractère.
    pub(super) fn read<E: Examination>(
        &self,
        start: usize,
        examination: &mut E,
    ) -> Result<Option<(Bracket, usize)>, E::Error> {
        examination.note(BRACKET_COST);
        let is_negated = matches!(self.text.get(start), Some(('!' | '^', false)));
        let mut position = start + usize::from(is_negated);
        let mut ranges = Vec::new();
        let mut bracket = Bracket {
            is_negated,
            ascii: 0,
            ranges: RangeSet::new(Vec::new()),
            has_white_spaces: false,
            has_visible: false,
        };
        // Un `]` en première position fait partie de l'ensemble.
        while let Some((member, length)) = Member::parse(&self.text[position..]) {
            examination.step()?;
            examination.note(MEMBER_COST);
            position += length;
            // Le plus souvent dès le premier élément : rien n'est alors gardé pour rien.
            if !self.closes_from[position] {
                return Ok(None);
            }
            match member {
                Member::Range(first, last) => {
                    bracket.ascii |= ascii_between(first, last);
                    if !last.is_ascii() {
                        ranges.push((first, last));
                    }
                }
                Member::Class(class) => {
                    examination.note(CLASS_COST);
                    bracket.add(class);
                }
            }
            if self.text.get(position) == Some(&CLOSING) {
                if !ranges.is_empty() {
                    bracket.ranges = RangeSet::new(ranges);
                    examination.note(RANGES_COST + bracket.ranges.cost_of_sorting());
                }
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
    /// Dans l'ordre de leur déclaration.
    const ALL: [Self; 12] = [
        Self::Alpha,
        Self::Digit,
        Self::Alnum,
        Self::Upper,
        Self::Lower,
        Self::Space,
        Self::Blank,
        Self::Punct,
        Self::HexDigit,
        Self::Print,
        Self::Graph,
        Self::Control,
    ];
    /// Caractères ASCII de chaque classe, calculés à la compilation.
    const ASCII: [u128; 12] = {
        let mut sets = [0; 12];
        let mut class = 0;
        while class < sets.len() {
            let mut code = 0;
            while code < ASCII {
                let character = code as char;
                if Self::ALL[class].has_ascii(character) {
                    sets[class] |= bit(character);
                }
                code += 1;
            }
            class += 1;
        }
        sets
    };

    fn named(name: &[u8]) -> Option<Self> {
        Some(match name {
            b"alpha" => Self::Alpha,
            b"digit" => Self::Digit,
            b"alnum" => Self::Alnum,
            b"upper" => Self::Upper,
            b"lower" => Self::Lower,
            b"space" => Self::Space,
            b"blank" => Self::Blank,
            b"punct" => Self::Punct,
            b"xdigit" => Self::HexDigit,
            b"print" => Self::Print,
            b"graph" => Self::Graph,
            b"cntrl" => Self::Control,
            _ => return None,
        })
    }

    /// Lit `nom:]` au début de `text` : la classe et sa longueur.
    fn parse(text: &[PatternCharacter]) -> Option<(Self, usize)> {
        let mut name = [0; MAX_CLASS_NAME];
        let mut length = 0;
        loop {
            let (character, _) = *text.get(length)?;
            if character == ':' {
                break;
            }
            // Un nom n'a que des lettres sans accent : presque tout texte est écarté ici.
            *name.get_mut(length)? = u8::try_from(character).ok()?;
            length += 1;
        }
        let is_closed = matches!(text.get(length + 1), Some((']', _)));
        let class = Self::named(&name[..length])?;
        is_closed.then_some((class, length + 2))
    }

    fn ascii(self) -> u128 {
        Self::ASCII[self as usize]
    }

    /// Comme avec `LC_ALL=C` : une lettre accentuée n'est pas `alpha`.
    const fn has_ascii(self, character: char) -> bool {
        match self {
            Self::Alpha => character.is_ascii_alphabetic(),
            Self::Digit => character.is_ascii_digit(),
            Self::Alnum => character.is_ascii_alphanumeric(),
            Self::Upper => character.is_ascii_uppercase(),
            Self::Lower => character.is_ascii_lowercase(),
            Self::Space => matches!(character, '\t'..='\r' | ' '),
            Self::Blank => matches!(character, ' ' | '\t'),
            Self::Punct => character.is_ascii_punctuation(),
            Self::HexDigit => character.is_ascii_hexdigit(),
            Self::Print => matches!(character, ' '..='~'),
            Self::Graph => matches!(character, '!'..='~'),
            Self::Control => character.is_ascii_control(),
        }
    }
}
