//! Ce que le serveur sait faire pour un joueur : une structure par action, avec une méthode `execute`.

mod current_session;
mod list_missions;
mod load_run;
mod login;
mod logout;
mod reset_run;
mod save_run;
#[cfg(test)]
mod tests;

use thiserror::Error;

pub use current_session::{ActiveSession, CurrentSession, Renewal};
pub use list_missions::{Dashboard, ListMissions, MissionOverview, MissionState};
pub use load_run::LoadRun;
pub use login::{Login, LoginError, OpenedSession};
pub use logout::Logout;
pub use reset_run::ResetRun;
pub use save_run::{PendingSave, SaveRun, SaveRunError, SavedRun};

use crate::ports::TechnicalError;

/// Refus de lire ou d'effacer une partie.
#[derive(Debug, Error)]
pub enum RunError {
    #[error("mission inconnue")]
    UnknownMission,
    #[error(transparent)]
    Technical(#[from] TechnicalError),
}
