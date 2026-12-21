use super::TechnicalError;
use crate::domain::SessionToken;

/// Fabrique de jetons impossibles à deviner.
pub trait TokenGenerator: Send + Sync {
    fn generate(&self) -> Result<SessionToken, TechnicalError>;
}
