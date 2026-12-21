//! Versions en mémoire des ports, et tests de contrat que toute implémentation doit passer.

// Ce module ne sert qu'aux tests, y compris ceux des autres crates.
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]

pub mod contracts;
mod doubles;
mod store;

pub use doubles::{CountingTokens, ManualClock, PlainPasswords, ScriptedReplays};
pub use store::InMemoryStore;
