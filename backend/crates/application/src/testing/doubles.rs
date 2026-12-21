use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};

use async_trait::async_trait;

use crate::domain::{PasswordHash, SessionToken, Timestamp};
use crate::ports::{
    Clock, PasswordHasher, ReplayFailure, ReplayInput, ReplayOutcome, ReplayRunner, TechnicalError,
    TokenGenerator, VerificationError,
};

/// Horloge que le test avance lui-même.
pub struct ManualClock(AtomicI64);

impl ManualClock {
    pub fn at(now: Timestamp) -> Self {
        Self(AtomicI64::new(now.as_ms()))
    }

    pub fn set(&self, now: Timestamp) {
        self.0.store(now.as_ms(), Ordering::SeqCst);
    }
}

impl Clock for ManualClock {
    fn now(&self) -> Timestamp {
        Timestamp::from_ms(self.0.load(Ordering::SeqCst))
    }
}

/// Jetons prévisibles : `jeton-1`, `jeton-2`…
#[derive(Default)]
pub struct CountingTokens(AtomicUsize);

impl TokenGenerator for CountingTokens {
    fn generate(&self) -> Result<SessionToken, TechnicalError> {
        let number = self.0.fetch_add(1, Ordering::SeqCst) + 1;
        Ok(SessionToken::new(format!("jeton-{number}")))
    }
}

/// « Empreintes » en clair, et liste de celles qui ont été vérifiées.
#[derive(Default)]
pub struct PlainPasswords(Mutex<Vec<PasswordHash>>);

impl PlainPasswords {
    pub fn verified(&self) -> Vec<PasswordHash> {
        self.0.lock().unwrap().clone()
    }
}

#[async_trait]
impl PasswordHasher for PlainPasswords {
    async fn verify(&self, password: &str, hash: &PasswordHash) -> Result<bool, VerificationError> {
        self.0.lock().unwrap().push(hash.clone());
        Ok(password == hash.as_str())
    }

    fn decoy(&self) -> PasswordHash {
        PasswordHash::new("leurre")
    }
}

type Script = dyn Fn(ReplayInput) -> Result<ReplayOutcome, ReplayFailure> + Send + Sync;

/// Rejeu dont le test décide du résultat.
pub struct ScriptedReplays(Box<Script>);

impl ScriptedReplays {
    pub fn new(
        script: impl Fn(ReplayInput) -> Result<ReplayOutcome, ReplayFailure> + Send + Sync + 'static,
    ) -> Self {
        Self(Box::new(script))
    }
}

#[async_trait]
impl ReplayRunner for ScriptedReplays {
    async fn replay(&self, input: ReplayInput) -> Result<ReplayOutcome, ReplayFailure> {
        (self.0)(input)
    }
}
