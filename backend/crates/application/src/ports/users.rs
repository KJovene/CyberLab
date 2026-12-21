use async_trait::async_trait;

use super::TechnicalError;
use crate::domain::{Credentials, User, UserId};

#[async_trait]
pub trait UserRepository: Send + Sync {
    async fn find(&self, id: &UserId) -> Result<Option<User>, TechnicalError>;

    /// `email` : en minuscules. `None` aussi pour un compte sans mot de passe.
    async fn credentials(&self, email: &str) -> Result<Option<Credentials>, TechnicalError>;
}
