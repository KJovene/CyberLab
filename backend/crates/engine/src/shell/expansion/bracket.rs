use crate::text::is_white_space;

/// Ensemble de caractères d'un motif : `[a-z]`, `[!0-9]`, `[[:alpha:]_]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Bracket {
    is_negated: bool,
    members: Vec<Member>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Member {
    /// Bornes comprises ; un caractère seul est les deux à la fois.
    Range(char, char),
    Class(Class),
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

/// Caractère d'un motif, et s'il est protégé.
type PatternCharacter = (char, bool);

const fn plain(character: char) -> PatternCharacter {
    (character, false)
}

impl Bracket {
    /// Lit un ensemble dont le `[` vient d'être lu : l'ensemble et les caractères qui le suivent. `None` s'il
    /// n'est jamais fermé : le `[` n'est alors qu'un caractère.
    pub(super) fn parse(text: &[PatternCharacter]) -> Option<(Self, &[PatternCharacter])> {
        let (is_negated, mut rest) = match text {
            [('!' | '^', false), rest @ ..] => (true, rest),
            _ => (false, text),
        };
        let mut members = Vec::new();
        loop {
            // Un `]` en première position fait partie de l'ensemble.
            if let [first, after @ ..] = rest
                && *first == plain(']')
                && !members.is_empty()
            {
                return Some((
                    Self {
                        is_negated,
                        members,
                    },
                    after,
                ));
            }
            let (member, after) = Member::parse(rest)?;
            members.push(member);
            rest = after;
        }
    }

    pub(super) fn contains(&self, character: char) -> bool {
        let is_member = self.members.iter().any(|member| member.matches(character));
        is_member != self.is_negated
    }
}

impl Member {
    fn parse(text: &[PatternCharacter]) -> Option<(Self, &[PatternCharacter])> {
        if let [('[', false), (':', false), rest @ ..] = text
            && let Some((class, after)) = Class::parse(rest)
        {
            return Some((Self::Class(class), after));
        }
        match text {
            [(first, _), ('-', false), last, after @ ..] if *last != plain(']') => {
                Some((Self::Range(*first, last.0), after))
            }
            [(character, _), after @ ..] => Some((Self::Range(*character, *character), after)),
            [] => None,
        }
    }

    fn matches(self, character: char) -> bool {
        match self {
            Self::Range(first, last) => (first..=last).contains(&character),
            Self::Class(class) => class.contains(character),
        }
    }
}

impl Class {
    /// Lit `nom:]`.
    fn parse(text: &[PatternCharacter]) -> Option<(Self, &[PatternCharacter])> {
        let end = text.iter().position(|(character, _)| *character == ':')?;
        let (name, after) = text.split_at(end);
        let [_, (']', _), after @ ..] = after else {
            return None;
        };
        let name: String = name.iter().map(|(character, _)| character).collect();
        Some((Self::named(&name)?, after))
    }

    fn named(name: &str) -> Option<Self> {
        Some(match name {
            "alpha" => Self::Alpha,
            "digit" => Self::Digit,
            "alnum" => Self::Alnum,
            "upper" => Self::Upper,
            "lower" => Self::Lower,
            "space" => Self::Space,
            "blank" => Self::Blank,
            "punct" => Self::Punct,
            "xdigit" => Self::HexDigit,
            "print" => Self::Print,
            "graph" => Self::Graph,
            "cntrl" => Self::Control,
            _ => return None,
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
