use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard};

use async_trait::async_trait;

use crate::domain::{
    CompletedMission, Credentials, MissionRecord, RunCommit, RunKey, SavedState, Session,
    StoredRun, Timestamp, TokenDigest, User, UserId,
};
use crate::ports::{
    CommitError, ProgressRepository, RunRepository, SessionRepository, TechnicalError,
    UserRepository,
};

/// Tous les dépôts, en mémoire.
#[derive(Default)]
pub struct InMemoryStore(Mutex<Tables>);

#[derive(Default)]
struct Tables {
    accounts: Vec<Credentials>,
    sessions: BTreeMap<TokenDigest, Session>,
    runs: BTreeMap<RunKey, RunCommit>,
    completed: BTreeMap<RunKey, CompletedMission>,
}

impl InMemoryStore {
    pub fn with_accounts(accounts: impl IntoIterator<Item = Credentials>) -> Self {
        Self(Mutex::new(Tables {
            accounts: accounts.into_iter().collect(),
            ..Tables::default()
        }))
    }

    fn tables(&self) -> MutexGuard<'_, Tables> {
        self.0.lock().unwrap()
    }
}

#[async_trait]
impl UserRepository for InMemoryStore {
    async fn find(&self, id: &UserId) -> Result<Option<User>, TechnicalError> {
        let tables = self.tables();
        let mut users = tables.accounts.iter().map(|account| &account.user);
        Ok(users.find(|user| user.id == *id).cloned())
    }

    async fn credentials(&self, email: &str) -> Result<Option<Credentials>, TechnicalError> {
        let tables = self.tables();
        let mut accounts = tables.accounts.iter();
        Ok(accounts
            .find(|account| account.user.email == email)
            .cloned())
    }
}

#[async_trait]
impl SessionRepository for InMemoryStore {
    async fn create(
        &self,
        digest: &TokenDigest,
        session: &Session,
        _now: Timestamp,
    ) -> Result<(), TechnicalError> {
        self.tables()
            .sessions
            .insert(digest.clone(), session.clone());
        Ok(())
    }

    async fn find(&self, digest: &TokenDigest) -> Result<Option<Session>, TechnicalError> {
        Ok(self.tables().sessions.get(digest).cloned())
    }

    async fn extend(
        &self,
        digest: &TokenDigest,
        session: &Session,
        _now: Timestamp,
    ) -> Result<bool, TechnicalError> {
        let mut tables = self.tables();
        let Some(stored) = tables.sessions.get_mut(digest) else {
            return Ok(false);
        };
        stored.expires_at = session.expires_at;
        Ok(true)
    }

    async fn delete(&self, digest: &TokenDigest) -> Result<(), TechnicalError> {
        self.tables().sessions.remove(digest);
        Ok(())
    }

    async fn delete_expired(&self, user_id: &UserId, now: Timestamp) -> Result<(), TechnicalError> {
        let is_kept = |session: &Session| session.user_id != *user_id || !session.is_expired(now);
        let mut tables = self.tables();
        tables.sessions.retain(|_, session| is_kept(session));
        Ok(())
    }
}

#[async_trait]
impl RunRepository for InMemoryStore {
    async fn find(&self, key: &RunKey) -> Result<Option<StoredRun>, TechnicalError> {
        Ok(self.tables().runs.get(key).map(|run| StoredRun {
            started_at: run.started_at,
            actions: Some(run.actions.clone()),
        }))
    }

    async fn started_at(&self, key: &RunKey) -> Result<Option<Timestamp>, TechnicalError> {
        Ok(self.tables().runs.get(key).map(|run| run.started_at))
    }

    async fn delete(&self, key: &RunKey) -> Result<(), TechnicalError> {
        self.tables().runs.remove(key);
        Ok(())
    }

    async fn commit(&self, commit: RunCommit) -> Result<SavedState, CommitError> {
        let mut tables = self.tables();
        let current_start = tables.runs.get(&commit.key).map(|run| run.started_at);
        if current_start != commit.expected_start {
            return Err(CommitError::Restarted);
        }
        let acquired = tables.completed.get(&commit.key).cloned();
        let progress = commit.new_progress(acquired.as_ref().map(|done| &done.progress));
        if let Some(progress) = progress {
            let first_completed_at = acquired
                .as_ref()
                .map_or(commit.updated_at, |done| done.first_completed_at);
            tables.completed.insert(
                commit.key.clone(),
                CompletedMission {
                    first_completed_at,
                    progress,
                },
            );
        }
        let progress = tables
            .completed
            .get(&commit.key)
            .map(|done| done.progress.clone());
        tables.runs.insert(commit.key.clone(), commit);
        Ok(SavedState { progress })
    }
}

#[async_trait]
impl ProgressRepository for InMemoryStore {
    async fn records(
        &self,
        user_id: &UserId,
    ) -> Result<BTreeMap<String, MissionRecord>, TechnicalError> {
        let tables = self.tables();
        let mut records: BTreeMap<String, MissionRecord> = BTreeMap::new();
        for (key, run) in tables
            .runs
            .iter()
            .filter(|(key, _)| key.user_id == *user_id)
        {
            let record = records.entry(key.mission_id.clone()).or_default();
            record.run = Some((run.score, run.updated_at));
        }
        let completed = tables.completed.iter();
        for (key, done) in completed.filter(|(key, _)| key.user_id == *user_id) {
            let record = records.entry(key.mission_id.clone()).or_default();
            record.completed = Some(done.clone());
        }
        Ok(records)
    }
}
