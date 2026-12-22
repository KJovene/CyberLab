//! Exécution d'une ligne : listes, tubes, boucles, redirections et commandes.

mod command;
mod command_scope;
mod for_loop;
mod line;
mod pipe_element;
mod pipeline;
mod place;
mod redirection;
mod script;
mod script_call;
mod script_file;
mod script_frame;
mod stream;
#[cfg(test)]
mod tests;

pub(super) use line::Line;
pub(crate) use pipe_element::PipeElement;
