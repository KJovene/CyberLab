use std::sync::Arc;

use crate::domain::SessionToken;
use crate::ports::{SessionRepository, TechnicalError};

/// Ferme une session. Sans effet si elle est déjà fermée.
pub struct Logout {
    sessions: Arc<dyn SessionRepository>,
}

impl Logout {
    pub fn new(sessions: Arc<dyn SessionRepository>) -> Self {
        Self { sessions }
    }

    pub async fn execute(&self, token: &SessionToken) -> Result<(), TechnicalError> {
        self.sessions.delete(&token.digest()).await
    }
}
