use async_trait::async_trait;
use cyberlab_application::domain::{Credentials, PasswordHash, User, UserId};
use cyberlab_application::ports::{TechnicalError, UserRepository};
use sqlx::{FromRow, SqlitePool};

use super::{Database, failed};

pub struct SqliteUsers {
    pool: SqlitePool,
}

impl SqliteUsers {
    pub fn new(database: &Database) -> Self {
        Self {
            pool: database.pool(),
        }
    }
}

#[derive(FromRow)]
struct UserRow {
    id: String,
    email: String,
    username: String,
}

#[derive(FromRow)]
struct CredentialsRow {
    #[sqlx(flatten)]
    user: UserRow,
    password: String,
}

impl From<UserRow> for User {
    fn from(row: UserRow) -> Self {
        Self {
            id: UserId::new(row.id),
            username: row.username,
            email: row.email,
        }
    }
}

#[async_trait]
impl UserRepository for SqliteUsers {
    async fn find(&self, id: &UserId) -> Result<Option<User>, TechnicalError> {
        let row: Option<UserRow> = sqlx::query_as(
            "SELECT id, email, coalesce(display_username, username) AS username
             FROM user WHERE id = ?",
        )
        .bind(id.as_str())
        .fetch_optional(&self.pool)
        .await
        .map_err(failed("lecture d'un compte"))?;
        Ok(row.map(User::from))
    }

    async fn credentials(&self, email: &str) -> Result<Option<Credentials>, TechnicalError> {
        let row: Option<CredentialsRow> = sqlx::query_as(
            "SELECT user.id, user.email, coalesce(display_username, username) AS username, password
             FROM user JOIN account ON account.user_id = user.id
             WHERE user.email = ? AND provider_id = 'credential' AND password IS NOT NULL",
        )
        .bind(email)
        .fetch_optional(&self.pool)
        .await
        .map_err(failed("lecture d'un compte"))?;
        Ok(row.map(|row| Credentials {
            user: row.user.into(),
            password_hash: PasswordHash::new(row.password),
        }))
    }
}
