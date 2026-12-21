use async_trait::async_trait;
use cyberlab_application::domain::{Session, Timestamp, TokenDigest, UserId};
use cyberlab_application::ports::{SessionRepository, TechnicalError};
use sqlx::SqlitePool;

use super::{Database, failed};

/// Sessions ouvertes. La colonne `token` contient l'empreinte du jeton, jamais le jeton.
pub struct SqliteSessions {
    pool: SqlitePool,
}

impl SqliteSessions {
    pub fn new(database: &Database) -> Self {
        Self {
            pool: database.pool(),
        }
    }
}

#[async_trait]
impl SessionRepository for SqliteSessions {
    async fn create(
        &self,
        digest: &TokenDigest,
        session: &Session,
        now: Timestamp,
    ) -> Result<(), TechnicalError> {
        sqlx::query(
            "INSERT INTO session (id, token, user_id, expires_at, created_at, updated_at)
             VALUES (lower(hex(randomblob(16))), ?1, ?2, ?3, ?4, ?4)",
        )
        .bind(digest.as_str())
        .bind(session.user_id.as_str())
        .bind(session.expires_at.as_ms())
        .bind(now.as_ms())
        .execute(&self.pool)
        .await
        .map_err(failed("création d'une session"))?;
        Ok(())
    }

    async fn find(&self, digest: &TokenDigest) -> Result<Option<Session>, TechnicalError> {
        let row: Option<(String, i64)> =
            sqlx::query_as("SELECT user_id, expires_at FROM session WHERE token = ?")
                .bind(digest.as_str())
                .fetch_optional(&self.pool)
                .await
                .map_err(failed("lecture d'une session"))?;
        Ok(row.map(|(user_id, expires_at)| Session {
            user_id: UserId::new(user_id),
            expires_at: Timestamp::from_ms(expires_at),
        }))
    }

    async fn extend(
        &self,
        digest: &TokenDigest,
        session: &Session,
        now: Timestamp,
    ) -> Result<bool, TechnicalError> {
        let updated =
            sqlx::query("UPDATE session SET expires_at = ?, updated_at = ? WHERE token = ?")
                .bind(session.expires_at.as_ms())
                .bind(now.as_ms())
                .bind(digest.as_str())
                .execute(&self.pool)
                .await
                .map_err(failed("prolongation d'une session"))?;
        Ok(updated.rows_affected() > 0)
    }

    async fn delete(&self, digest: &TokenDigest) -> Result<(), TechnicalError> {
        sqlx::query("DELETE FROM session WHERE token = ?")
            .bind(digest.as_str())
            .execute(&self.pool)
            .await
            .map_err(failed("fermeture d'une session"))?;
        Ok(())
    }

    async fn delete_expired(&self, user_id: &UserId, now: Timestamp) -> Result<(), TechnicalError> {
        sqlx::query("DELETE FROM session WHERE user_id = ? AND expires_at < ?")
            .bind(user_id.as_str())
            .bind(now.as_ms())
            .execute(&self.pool)
            .await
            .map_err(failed("effacement des sessions expirées"))?;
        Ok(())
    }
}
