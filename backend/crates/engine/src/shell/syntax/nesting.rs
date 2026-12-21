use super::cursor::Cursor;
use super::error::SyntaxError;
use crate::shell::limit::LimitExceeded;

/// Guillemets et substitutions ouverts dans une même construction.
pub(super) const MAX_NESTING: usize = 64;
pub(super) const NESTING_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication des guillemets et substitutions",
    MAX_NESTING as u64,
);

/// Construction dont il faut trouver la fin, sans analyser ce qu'elle contient.
#[derive(Debug, Clone, Copy)]
pub(super) enum Enclosure {
    /// `"…"`
    DoubleQuotes,
    /// `$(…)`, avec le nombre de parenthèses ouvertes.
    Parentheses { open: usize },
    /// `${…}`, avec le nombre d'accolades ouvertes. Entre guillemets doubles, l'apostrophe y est un caractère
    /// ordinaire.
    Braces { open: usize, is_quoted: bool },
}

enum Step {
    Inside,
    Opens(Enclosure),
    Closes,
}

impl Enclosure {
    pub(super) const SUBSTITUTION: Self = Self::Parentheses { open: 1 };

    pub(super) const fn parameter(is_quoted: bool) -> Self {
        Self::Braces { open: 1, is_quoted }
    }

    /// Contenu de la construction, dont l'ouverture vient d'être lue ; la fermeture est lue aussi. Les
    /// constructions intérieures sont suivies dans une pile à part : leur nombre ne coûte pas de récursion.
    pub(super) fn read_content<'a>(self, cursor: &mut Cursor<'a>) -> Result<&'a str, SyntaxError> {
        let start = cursor.position();
        let mut end = start;
        let mut open = vec![self];
        while let Some(current) = open.last_mut() {
            end = cursor.position();
            let step = current.step(cursor);
            match step.ok_or(SyntaxError::Unclosed(self.closing()))? {
                Step::Inside => {}
                Step::Opens(_) if open.len() > MAX_NESTING => {
                    return Err(SyntaxError::TooNested(NESTING_LIMIT));
                }
                Step::Opens(inner) => open.push(inner),
                Step::Closes => {
                    open.pop();
                }
            }
        }
        Ok(cursor.between(start, end))
    }

    fn closing(self) -> char {
        match self {
            Self::DoubleQuotes => '"',
            Self::Parentheses { .. } => ')',
            Self::Braces { .. } => '}',
        }
    }

    /// Avance d'un caractère, ou d'un texte protégé entier ; `None` si le texte s'arrête avant la fermeture.
    fn step(&mut self, cursor: &mut Cursor<'_>) -> Option<Step> {
        match (cursor.take()?, &mut *self) {
            ('\\', _) => {
                cursor.take();
            }
            ('`', _) => {
                cursor.take_until_unescaped('`')?;
            }
            (
                '\'',
                Self::Parentheses { .. }
                | Self::Braces {
                    is_quoted: false, ..
                },
            ) => {
                cursor.take_until('\'')?;
            }
            ('"', Self::DoubleQuotes) => return Some(Step::Closes),
            ('"', _) => return Some(Step::Opens(Self::DoubleQuotes)),
            ('$', current) => return Some(current.opened_by_dollar(cursor)),
            ('(', Self::Parentheses { open }) | ('{', Self::Braces { open, .. }) => *open += 1,
            (')', Self::Parentheses { open }) | ('}', Self::Braces { open, .. }) => {
                *open -= 1;
                if *open == 0 {
                    return Some(Step::Closes);
                }
            }
            _ => {}
        }
        Some(Step::Inside)
    }

    /// `${` ou `$(`, le dollar étant lu. Entre parenthèses, `$(` n'est qu'une parenthèse de plus.
    fn opened_by_dollar(self, cursor: &mut Cursor<'_>) -> Step {
        let (is_quoted, counts_parentheses) = match self {
            Self::DoubleQuotes => (true, false),
            Self::Parentheses { .. } => (false, true),
            Self::Braces { is_quoted, .. } => (is_quoted, false),
        };
        if cursor.take_text("{") {
            Step::Opens(Self::parameter(is_quoted))
        } else if !counts_parentheses && cursor.take_text("(") {
            Step::Opens(Self::SUBSTITUTION)
        } else {
            Step::Inside
        }
    }
}
