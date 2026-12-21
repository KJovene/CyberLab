use std::sync::Arc;

use thiserror::Error;

use crate::domain::{Session, SessionToken, User};
use crate::ports::{
    Clock, PasswordHasher, SessionRepository, TechnicalError, TokenGenerator, UserRepository,
    VerificationError,
};

/// Ouvre une session avec une adresse e-mail et un mot de passe.
pub struct Login {
    users: Arc<dyn UserRepository>,
    sessions: Arc<dyn SessionRepository>,
    passwords: Arc<dyn PasswordHasher>,
    tokens: Arc<dyn TokenGenerator>,
    clock: Arc<dyn Clock>,
}

#[derive(Debug)]
pub struct OpenedSession {
    pub user: User,
    pub token: SessionToken,
}

#[derive(Debug, Error)]
pub enum LoginError {
    /// Compte inconnu ou mauvais mot de passe : rien ne dit lequel des deux.
    #[error("e-mail ou mot de passe incorrect")]
    WrongCredentials,
    #[error("trop de connexions en attente")]
    Busy,
    #[error(transparent)]
    Technical(#[from] TechnicalError),
}

impl From<VerificationError> for LoginError {
    fn from(error: VerificationError) -> Self {
        match error {
            VerificationError::Busy => Self::Busy,
            VerificationError::Technical(error) => Self::Technical(error),
        }
    }
}

impl Login {
    pub fn new(
        users: Arc<dyn UserRepository>,
        sessions: Arc<dyn SessionRepository>,
        passwords: Arc<dyn PasswordHasher>,
        tokens: Arc<dyn TokenGenerator>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            users,
            sessions,
            passwords,
            tokens,
            clock,
        }
    }

    pub async fn execute(&self, email: &str, password: &str) -> Result<OpenedSession, LoginError> {
        let (user, hash) = match self.users.credentials(&email.to_lowercase()).await? {
            Some(account) => (Some(account.user), account.password_hash),
            None => (None, self.passwords.decoy()),
        };
        // Toujours calculé, même sans compte : la durée de la réponse ne dit pas si l'adresse est connue.
        let is_correct = self.passwords.verify(password, &hash).await?;
        let user = user
            .filter(|_| is_correct)
            .ok_or(LoginError::WrongCredentials)?;

        let token = self.tokens.generate()?;
        let now = self.clock.now();
        self.sessions.delete_expired(&user.id, now).await?;
        let session = Session::opened(user.id.clone(), now);
        self.sessions.create(&token.digest(), &session, now).await?;
        Ok(OpenedSession { user, token })
    }
}
