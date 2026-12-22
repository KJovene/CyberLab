use crate::shell::syntax::{Expansion, QuotedPart, Segment};

/// Morceau d'un mot, guillemets retirés.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Piece {
    /// Tapé hors guillemets : accolades, tilde et motifs s'y appliquent.
    Literal(String),
    /// Entre guillemets, ou après `\`. Vide, il garde tout de même son mot.
    Protected(String),
    Expansion {
        expansion: Expansion,
        is_quoted: bool,
    },
}

impl Piece {
    pub(super) fn read_all(segments: &[Segment]) -> Vec<Self> {
        let mut pieces = Vec::with_capacity(segments.len());
        for segment in segments {
            match segment {
                Segment::Literal(text) => pieces.push(Self::Literal(text.clone())),
                Segment::Protected(text) => pieces.push(Self::Protected(text.clone())),
                Segment::DoubleQuoted(parts) if parts.is_empty() => {
                    pieces.push(Self::Protected(String::new()));
                }
                Segment::DoubleQuoted(parts) => pieces.extend(parts.iter().map(Self::quoted)),
                Segment::Expansion(expansion) => pieces.push(Self::Expansion {
                    expansion: expansion.clone(),
                    is_quoted: false,
                }),
            }
        }
        pieces
    }

    fn quoted(part: &QuotedPart) -> Self {
        match part {
            QuotedPart::Literal(text) => Self::Protected(text.clone()),
            QuotedPart::Expansion(expansion) => Self::Expansion {
                expansion: expansion.clone(),
                is_quoted: true,
            },
        }
    }
}
