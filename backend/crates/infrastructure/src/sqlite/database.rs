use std::path::Path;
use std::time::Duration;

use cyberlab_application::ports::TechnicalError;
use sqlx::SqlitePool;
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};

use super::legacy_schema;

static MIGRATIONS: Migrator = sqlx::migrate!("./migrations");

const MAX_CONNECTIONS: u32 = 5;
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Base ouverte, à jour de ses migrations.
#[derive(Debug, Clone)]
pub struct Database {
    pool: SqlitePool,
}

impl Database {
    /// Ouvre la base `file`, créée avec son dossier si elle n'existe pas, puis applique les migrations.
    pub async fn open(file: &Path) -> Result<Self, TechnicalError> {
        if let Some(folder) = file.parent() {
            std::fs::create_dir_all(folder)
                .map_err(|error| TechnicalError::new("création du dossier de la base", error))?;
        }
        let options = SqliteConnectOptions::new()
            .filename(file)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .foreign_keys(true)
            .busy_timeout(BUSY_TIMEOUT);
        let pool = SqlitePoolOptions::new()
            .max_connections(MAX_CONNECTIONS)
            .connect_with(options)
            .await
            .map_err(|error| TechnicalError::new("ouverture de la base", error))?;
        // Avant toute modification : une base refusée reste telle quelle.
        legacy_schema::check(&pool, &MIGRATIONS)
            .await
            .map_err(|error| TechnicalError::new("reprise de la base", error))?;
        MIGRATIONS
            .run(&pool)
            .await
            .map_err(|error| TechnicalError::new("migration de la base", error))?;
        Ok(Self { pool })
    }

    pub async fn close(self) {
        self.pool.close().await;
    }

    pub(super) fn pool(&self) -> SqlitePool {
        self.pool.clone()
    }
}
