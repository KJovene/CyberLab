//! Événements du monde simulé : les missions valident leurs objectifs sur eux, jamais sur le texte des
//! commandes.

mod event_log;
mod game_event;
#[cfg(test)]
mod tests;

pub(crate) use event_log::EventMark;
pub use event_log::{EventLog, FULL_LOG_MESSAGE};
pub use game_event::{GameEvent, LoginMethod, ServiceAction, ServiceState, SwitchCommand};
