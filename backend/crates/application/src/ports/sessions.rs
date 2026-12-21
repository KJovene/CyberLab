use async_trait::async_trait;

use super::TechnicalError;
use crate::domain::{Session, Timestamp, TokenDigest, UserId};

#[async_trait]
pub trait SessionRepository: Send + Sync {
    async fn create(
        &self,
        digest: &TokenDigest,
        session: &Session,
        now: Timestamp,
    ) -> Result<(), TechnicalError>;

    async fn find(&self, digest: &TokenDigest) -> Result<Option<Session>, TechnicalError>;

    /// Enregistre la nouvelle fin de `session` ; faux si elle a été fermée entre-temps.
    async fn extend(
        &self,
        digest: &TokenDigest,
        session: &Session,
        now: Timestamp,
    ) -> Result<bool, TechnicalError>;

    /// Sans effet si la session n'existe pas.
    async fn delete(&self, digest: &TokenDigest) -> Result<(), TechnicalError>;

    /// Efface les sessions d'un joueur déjà expirées à `now`.
    async fn delete_expired(&self, user_id: &UserId, now: Timestamp) -> Result<(), TechnicalError>;
}
