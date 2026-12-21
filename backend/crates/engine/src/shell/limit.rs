use thiserror::Error;

/// Limite du simulateur dépassée. Le nombre fait partie du message : le joueur sait quoi réduire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("bash: (CyberLab) {what} limité à {maximum}")]
pub(crate) struct LimitExceeded {
    what: &'static str,
    maximum: u64,
}

impl LimitExceeded {
    pub(crate) const fn new(what: &'static str, maximum: u64) -> Self {
        Self { what, maximum }
    }
}
