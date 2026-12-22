//! Contenu des missions et catalogue.

mod accounts;
pub mod catalogue;
mod initiation;
mod registry;
#[cfg(feature = "testing")]
pub mod testing;

pub use registry::{MissionRegistry, registry};
