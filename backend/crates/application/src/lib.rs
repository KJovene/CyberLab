//! Comptes, parties et progression : entités, cas d'usage et ports.
//!
//! Cette couche ne connaît ni HTTP, ni SQL : elle reçoit ses dépendances par les traits de `ports`.

pub mod domain;
pub mod ports;
#[cfg(any(test, feature = "testing"))]
pub mod testing;
pub mod use_cases;
