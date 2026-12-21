use std::sync::Arc;

use crate::domain::{SessionToken, User};
use crate::ports::{Clock, SessionRepository, TechnicalError, UserRepository};

/// Retrouve le joueur connecté à partir de son jeton.
pub struct CurrentSession {
    sessions: Arc<dyn SessionRepository>,
    users: Arc<dyn UserRepository>,
    clock: Arc<dyn Clock>,
}

/// Ce que la requête a le droit de faire à la session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Renewal {
    /// La prolonger, si elle ne l'a pas été depuis un jour.
    Allowed,
    /// La lire seulement.
    Never,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveSession {
    pub user: User,
    /// La session vient d'être prolongée : le cookie doit l'être aussi.
    pub is_renewed: bool,
}

impl CurrentSession {
    pub fn new(
        sessions: Arc<dyn SessionRepository>,
        users: Arc<dyn UserRepository>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            sessions,
            users,
            clock,
        }
    }

    /// `None` si le jeton est inconnu ou la session expirée.
    pub async fn execute(
        &self,
        token: &SessionToken,
        renewal: Renewal,
    ) -> Result<Option<ActiveSession>, TechnicalError> {
        let digest = token.digest();
        let Some(session) = self.sessions.find(&digest).await? else {
            return Ok(None);
        };
        let now = self.clock.now();
        if session.is_expired(now) {
            self.sessions.delete(&digest).await?;
            return Ok(None);
        }
        let renewed = match renewal {
            Renewal::Allowed => session.renewed(now),
            Renewal::Never => None,
        };
        if let Some(renewed) = &renewed
            && !self.sessions.extend(&digest, renewed, now).await?
        {
            return Ok(None);
        }
        let user = self.users.find(&session.user_id).await?;
        Ok(user.map(|user| ActiveSession {
            user,
            is_renewed: renewed.is_some(),
        }))
    }
}
