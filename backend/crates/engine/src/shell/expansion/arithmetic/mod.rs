//! Calculs entiers de `$((…))`, sur 64 bits signés comme bash. Les affectations (`=`, `++`…) et les bases `b#n`
//! ne sont pas simulées.

mod error;
mod evaluator;
mod operations;
mod parser;
mod token;
mod tree;

pub(crate) use error::ArithmeticError;
pub(crate) use evaluator::{ArithmeticWork, Variables, evaluate};
