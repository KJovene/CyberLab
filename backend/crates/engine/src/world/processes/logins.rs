//! Connexions à une machine pendant la partie : ce que `last` montre.

/// Désigne une connexion dans son journal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoginId(usize);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginRecord {
    user: String,
    terminal: String,
    origin: String,
    opened_at_ms: i64,
    closed_at_ms: Option<i64>,
}

/// Connexions d'une machine, de la plus ancienne à la plus récente.
#[derive(Debug, Clone, Default)]
pub struct LoginLog(Vec<LoginRecord>);

impl LoginRecord {
    /// Connexion ouverte. `origin` : adresse d'où elle vient.
    pub fn new(
        user: impl Into<String>,
        terminal: impl Into<String>,
        origin: impl Into<String>,
        opened_at_ms: i64,
    ) -> Self {
        Self {
            user: user.into(),
            terminal: terminal.into(),
            origin: origin.into(),
            opened_at_ms,
            closed_at_ms: None,
        }
    }

    pub fn user(&self) -> &str {
        &self.user
    }

    pub fn terminal(&self) -> &str {
        &self.terminal
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn opened_at_ms(&self) -> i64 {
        self.opened_at_ms
    }

    /// Fin de la connexion ; `None` tant qu'elle est ouverte.
    pub fn closed_at_ms(&self) -> Option<i64> {
        self.closed_at_ms
    }
}

impl LoginLog {
    pub fn open(&mut self, login: LoginRecord) -> LoginId {
        self.0.push(login);
        LoginId(self.0.len() - 1)
    }

    pub fn close(&mut self, id: LoginId, now_ms: i64) {
        if let Some(login) = self.0.get_mut(id.0) {
            login.closed_at_ms = Some(now_ms);
        }
    }

    pub fn records(&self) -> &[LoginRecord] {
        &self.0
    }
}
