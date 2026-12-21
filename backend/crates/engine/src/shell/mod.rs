//! Terminal : lit une ligne, lance sa commande et met sa sortie en forme.

mod error;
mod history;
mod interpreter;
mod lexer;
mod output;
#[cfg(test)]
mod tests;

pub(crate) use interpreter::Shell;
pub use output::{ExecOutput, OutputChunk, Stream};
