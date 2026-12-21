use std::collections::BTreeMap;

use async_trait::async_trait;
use cyberlab_application::domain::{
    CompletedMission, MissionRecord, RunKey, RunScore, Timestamp, UserId,
};
use cyberlab_application::ports::{ProgressRepository, TechnicalError};
use cyberlab_engine::game::{FixProgress, MissionProgress};
use serde_json::{Value, json};
use sqlx::{FromRow, SqliteConnection, SqlitePool};

use super::{Database, count, failed};

pub struct SqliteProgress {
    pool: SqlitePool,
}

impl SqliteProgress {
    pub fn new(database: &Database) -> Self {
        Self {
            pool: database.pool(),
        }
    }
}

#[derive(FromRow)]
struct ScoreRow {
    mission_id: String,
    done: i64,
    total: i64,
    captured: bool,
    hints_used: i64,
    updated_at: i64,
}

/// Ligne de `mission_progress`.
#[derive(FromRow)]
struct ProgressRow {
    mission_id: String,
    first_completed_at: i64,
    best_base_xp: i64,
    paths_found: String,
    fix_validated: bool,
    fix_revealed_before_validation: bool,
    hardening_count: i64,
}

impl ProgressRow {
    fn into_progress(self) -> MissionProgress {
        let fix = FixProgress::new(
            self.fix_revealed_before_validation,
            count(self.hardening_count),
        );
        // Ce qui est abîmé dans la liste est ignoré : l'XP de la meilleure partie reste acquise.
        let paths: Vec<Value> = serde_json::from_str(&self.paths_found).unwrap_or_default();
        let paths = paths.iter().filter_map(Value::as_str);
        MissionProgress::new(
            count(self.best_base_xp),
            paths.map(str::to_owned).collect(),
            self.fix_validated.then_some(fix),
        )
    }
}

#[async_trait]
impl ProgressRepository for SqliteProgress {
    async fn records(
        &self,
        user_id: &UserId,
    ) -> Result<BTreeMap<String, MissionRecord>, TechnicalError> {
        let runs: Vec<ScoreRow> = sqlx::query_as(
            "SELECT mission_id, done, total, captured, hints_used, updated_at
             FROM mission_runs WHERE user_id = ?",
        )
        .bind(user_id.as_str())
        .fetch_all(&self.pool)
        .await
        .map_err(failed("lecture des parties"))?;
        let completed: Vec<ProgressRow> =
            sqlx::query_as("SELECT * FROM mission_progress WHERE user_id = ?")
                .bind(user_id.as_str())
                .fetch_all(&self.pool)
                .await
                .map_err(failed("lecture de la progression"))?;

        let mut records: BTreeMap<String, MissionRecord> = BTreeMap::new();
        for row in runs {
            let score = RunScore {
                done: count(row.done),
                total: count(row.total),
                captured: row.captured,
                hints_used: count(row.hints_used),
            };
            let updated_at = Timestamp::from_ms(row.updated_at);
            records.entry(row.mission_id).or_default().run = Some((score, updated_at));
        }
        for mut row in completed {
            let mission_id = std::mem::take(&mut row.mission_id);
            records.entry(mission_id).or_default().completed = Some(CompletedMission {
                first_completed_at: Timestamp::from_ms(row.first_completed_at),
                progress: row.into_progress(),
            });
        }
        Ok(records)
    }
}

/// Progression acquise, lue dans la transaction d'une sauvegarde.
pub(super) async fn read(
    connection: &mut SqliteConnection,
    key: &RunKey,
) -> Result<Option<MissionProgress>, sqlx::Error> {
    let row: Option<ProgressRow> =
        sqlx::query_as("SELECT * FROM mission_progress WHERE user_id = ? AND mission_id = ?")
            .bind(key.user_id.as_str())
            .bind(&key.mission_id)
            .fetch_optional(connection)
            .await?;
    Ok(row.map(ProgressRow::into_progress))
}

/// Enregistre la progression ; la date de la première réussite n'est jamais remplacée.
pub(super) async fn write(
    connection: &mut SqliteConnection,
    key: &RunKey,
    progress: &MissionProgress,
    now: Timestamp,
) -> Result<(), sqlx::Error> {
    let fix = progress.fix();
    sqlx::query(
        "INSERT INTO mission_progress (user_id, mission_id, first_completed_at, best_base_xp, paths_found,
           fix_validated, fix_revealed_before_validation, hardening_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, mission_id) DO UPDATE SET
           best_base_xp = excluded.best_base_xp,
           paths_found = excluded.paths_found,
           fix_validated = excluded.fix_validated,
           fix_revealed_before_validation = excluded.fix_revealed_before_validation,
           hardening_count = excluded.hardening_count",
    )
    .bind(key.user_id.as_str())
    .bind(&key.mission_id)
    .bind(now.as_ms())
    .bind(progress.best_run_xp())
    .bind(json!(progress.paths_found()).to_string())
    .bind(fix.is_some())
    .bind(fix.is_some_and(FixProgress::revealed_before))
    .bind(fix.map_or(0, FixProgress::hardening))
    .execute(connection)
    .await?;
    Ok(())
}
