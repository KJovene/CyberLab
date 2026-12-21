use async_trait::async_trait;
use cyberlab_application::domain::{RunCommit, RunKey, SavedState, StoredRun, Timestamp};
use cyberlab_application::ports::{CommitError, RunRepository, TechnicalError};
use sqlx::{SqliteConnection, SqliteExecutor, SqlitePool};

use super::{Database, failed, journal_format, progress};

pub struct SqliteRuns {
    pool: SqlitePool,
}

impl SqliteRuns {
    pub fn new(database: &Database) -> Self {
        Self {
            pool: database.pool(),
        }
    }
}

#[async_trait]
impl RunRepository for SqliteRuns {
    async fn find(&self, key: &RunKey) -> Result<Option<StoredRun>, TechnicalError> {
        let row: Option<(String, i64, i64)> = sqlx::query_as(
            "SELECT actions, schema_version, started_at
             FROM mission_runs WHERE user_id = ? AND mission_id = ?",
        )
        .bind(key.user_id.as_str())
        .bind(&key.mission_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(failed("lecture d'une partie"))?;
        Ok(row.map(|(text, version, started_at)| {
            let actions = journal_format::decode(&text, version);
            if actions.is_none() {
                eprintln!(
                    "[cyberlab] Partie sauvegardée illisible (mission {}, utilisateur {}, format v{version}).",
                    key.mission_id, key.user_id
                );
            }
            StoredRun {
                started_at: Timestamp::from_ms(started_at),
                actions,
            }
        }))
    }

    async fn started_at(&self, key: &RunKey) -> Result<Option<Timestamp>, TechnicalError> {
        read_start(&self.pool, key)
            .await
            .map_err(failed("lecture d'une partie"))
    }

    async fn delete(&self, key: &RunKey) -> Result<(), TechnicalError> {
        sqlx::query("DELETE FROM mission_runs WHERE user_id = ? AND mission_id = ?")
            .bind(key.user_id.as_str())
            .bind(&key.mission_id)
            .execute(&self.pool)
            .await
            .map_err(failed("effacement d'une partie"))?;
        Ok(())
    }

    async fn commit(&self, commit: RunCommit) -> Result<SavedState, CommitError> {
        let failed = failed("enregistrement d'une partie");
        let actions = journal_format::encode(&commit.actions)
            .map_err(|error| TechnicalError::new("écriture d'un journal", error))?;
        // Écriture réservée dès le début : rien ne change entre les lectures et les écritures qui suivent. Une
        // erreur annule tout.
        let mut transaction = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(&failed)?;
        let current_start = read_start(&mut *transaction, &commit.key)
            .await
            .map_err(&failed)?;
        if current_start != commit.expected_start {
            return Err(CommitError::Restarted);
        }
        let saved = write(&mut transaction, &commit, &actions)
            .await
            .map_err(&failed)?;
        transaction.commit().await.map_err(&failed)?;
        Ok(saved)
    }
}

async fn read_start(
    executor: impl SqliteExecutor<'_>,
    key: &RunKey,
) -> Result<Option<Timestamp>, sqlx::Error> {
    let start: Option<i64> = sqlx::query_scalar(
        "SELECT started_at FROM mission_runs WHERE user_id = ? AND mission_id = ?",
    )
    .bind(key.user_id.as_str())
    .bind(&key.mission_id)
    .fetch_optional(executor)
    .await?;
    Ok(start.map(Timestamp::from_ms))
}

/// Écrit la partie, puis ce qu'elle ajoute à la progression.
async fn write(
    connection: &mut SqliteConnection,
    commit: &RunCommit,
    actions: &str,
) -> Result<SavedState, sqlx::Error> {
    let RunCommit { key, score, .. } = commit;
    sqlx::query(
        "INSERT INTO mission_runs (user_id, mission_id, started_at, actions, schema_version, done, total, captured,
           hints_used, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, mission_id) DO UPDATE SET
           actions = excluded.actions,
           schema_version = excluded.schema_version,
           done = excluded.done,
           total = excluded.total,
           captured = excluded.captured,
           hints_used = excluded.hints_used,
           updated_at = excluded.updated_at",
    )
    .bind(key.user_id.as_str())
    .bind(&key.mission_id)
    .bind(commit.started_at.as_ms())
    .bind(actions)
    .bind(journal_format::VERSION)
    .bind(score.done)
    .bind(score.total)
    .bind(score.captured)
    .bind(score.hints_used)
    .bind(commit.updated_at.as_ms())
    .execute(&mut *connection)
    .await?;

    let acquired = progress::read(connection, key).await?;
    let new_progress = commit.new_progress(acquired.as_ref());
    if let Some(new_progress) = &new_progress {
        progress::write(connection, key, new_progress, commit.updated_at).await?;
    }
    Ok(SavedState {
        progress: new_progress.or(acquired),
    })
}
