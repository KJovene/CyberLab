use crate::domain::Timestamp;

/// Heure réelle.
pub trait Clock: Send + Sync {
    fn now(&self) -> Timestamp;
}
