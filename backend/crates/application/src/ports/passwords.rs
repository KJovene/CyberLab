use async_trait::async_trait;
use thiserror::Error;

use super::TechnicalError;
use crate::domain::PasswordHash;

#[async_trait]
pub trait PasswordHasher: Send + Sync {
    /// Le calcul est fait en entier, que le mot de passe soit bon ou non.
    async fn verify(&self, password: &str, hash: &PasswordHash) -> Result<bool, VerificationError>;

    /// Empreinte valable d'aucun mot de passe connu, à vérifier quand le compte n'existe pas : la réponse prend
    /// alors le même temps.
    fn decoy(&self) -> PasswordHash;
}

#[derive(Debug, Error)]
pub enum VerificationError {
    /// Trop de vérifications attendent déjà.
    #[error("trop de mots de passe à vérifier")]
    Busy,
    #[error(transparent)]
    Technical(#[from] TechnicalError),
}
