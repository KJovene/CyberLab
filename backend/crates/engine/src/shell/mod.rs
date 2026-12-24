//! Terminal : lit une ligne, la développe, l'exécute et met sa sortie en forme.
//!
//! Chaque couche ne connaît que celles qui la précèdent : syntaxe (`syntax`), développement (`expansion`), session
//! (`session`), exécution (`execution`), interprète (`interpreter`). `stop`, ce qui arrête une ligne, est partagé, et les
//! modes de la session emploient `commands`.

mod execution;
mod expansion;
mod history;
mod interpreter;
mod output;
mod reading_work;
mod session;
mod shared_text;
mod stop;
mod syntax;
#[cfg(test)]
mod tests;

pub(crate) use execution::PipeElement;
pub(crate) use history::History;
pub(crate) use interpreter::{Input, Shell};
pub use output::{ExecOutput, OutputChunk, Stream};
pub use session::Environment;
pub(crate) use session::{
    Authentications, Mode, NewShell, Reply, Session, SessionStart, ShellStack, ShellState,
};
pub(crate) use shared_text::SharedText;
pub(crate) use syntax::{EscapeStyle, is_name, is_name_start, name_length};
