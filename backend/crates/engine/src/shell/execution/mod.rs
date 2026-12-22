//! Exécution d'une ligne : listes, tubes, boucles, redirections et commandes.

mod command;
mod command_scope;
mod for_loop;
mod line;
mod pipeline;
mod place;
mod redirection;
mod stream;
#[cfg(test)]
mod tests;

pub(super) use line::Line;
