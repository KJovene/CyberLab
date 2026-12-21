//! Terminal : lit une ligne, lance sa commande et met sa sortie en forme.

// À supprimer dès que l'interpréteur emploie `syntax`, `expansion` et `History`.
#![allow(
    dead_code,
    unused_imports,
    reason = "la syntaxe complète est prête avant l'interpréteur qui l'emploiera (plan 11, tâche 5)"
)]

mod error;
mod expansion;
mod history;
mod interpreter;
mod lexer;
mod limit;
mod output;
mod syntax;
#[cfg(test)]
mod tests;

pub(crate) use interpreter::Shell;
pub use output::{ExecOutput, OutputChunk, Stream};
