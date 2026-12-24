//! Façade du moteur pour le navigateur : elle convertit les données et délègue au moteur, sans aucune règle de jeu.

mod deadline;
mod error;
mod json;
mod panics;
mod session;
#[cfg(feature = "test-hooks")]
mod test_hooks;

pub use session::GameSession;
use wasm_bindgen::prelude::wasm_bindgen;

/// Au chargement du module. Un arrêt du moteur (« panic ») lève une exception sans explication : l'endroit du code va
/// dans la console du navigateur.
#[wasm_bindgen(start)]
fn start() {
    panics::hide_messages();
}
