//! Dépôts sur la base SQLite de l'application, reprise sur place.

mod database;
mod journal_format;
mod legacy_schema;
mod progress;
mod runs;
mod sessions;
mod users;

use cyberlab_application::ports::TechnicalError;

pub use database::Database;
pub use progress::SqliteProgress;
pub use runs::SqliteRuns;
pub use sessions::SqliteSessions;
pub use users::SqliteUsers;

/// Nombre relu de la base ; 0 s'il est négatif ou démesuré, ce que l'application n'écrit jamais.
fn count(value: i64) -> u32 {
    u32::try_from(value).unwrap_or(0)
}

/// À passer à `map_err` : erreur de la base pendant l'action décrite.
fn failed(context: &'static str) -> impl Fn(sqlx::Error) -> TechnicalError {
    move |error| TechnicalError::new(context, error)
}
