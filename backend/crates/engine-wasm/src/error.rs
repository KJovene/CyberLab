use cyberlab_engine::game::ReplayError;
use thiserror::Error;

/// Refus de la façade. `wasm-bindgen` en fait une `Error` JavaScript avec le même message.
#[derive(Debug, Error)]
pub enum FacadeError {
    #[error("Mission inconnue : {0}")]
    UnknownMission(String),
    #[error("Date de début invalide : {0}")]
    InvalidStart(String),
    #[error("Journal de partie illisible.")]
    UnreadableActions,
    #[error(transparent)]
    Replay(#[from] ReplayError),
    #[error("Résultat du moteur impossible à transmettre.")]
    UnreadableResult,
}
