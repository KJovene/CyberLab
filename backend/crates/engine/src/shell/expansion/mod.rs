//! Développement des mots : calculs `$((…))` et motifs.

mod arithmetic;
mod bracket;
mod pattern;
mod pattern_text;
mod range_set;
mod removal;
#[cfg(test)]
mod tests;

pub(crate) use arithmetic::{ArithmeticError, ArithmeticWork, Variables, evaluate};
pub(crate) use pattern::Pattern;
pub(crate) use pattern_text::PatternText;
pub(crate) use removal::{Checkpoint, PatternWork, Removal};
