//! Ce qu'est une mission, et ses règles : avancement des objectifs, flag, indices.
//!
//! Ne dépend ni du terminal ni des commandes : ce sont eux qui s'en servent.

mod definition;
mod game;
mod objectives;

pub use definition::{Condition, FlagPath, Mission, Objective, has_captured_flag};
pub use game::{Game, Hint};
pub use objectives::ObjectiveState;
pub(crate) use objectives::ObjectiveTracker;
