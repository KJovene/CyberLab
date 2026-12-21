//! Contrôle d'une base de l'application Next.js avant sa reprise.
//!
//! La première migration crée les tables absentes, mais ne complète pas une table trop ancienne : le serveur
//! démarrerait, puis échouerait à chaque requête.

use std::collections::{BTreeMap, BTreeSet};

use sqlx::migrate::Migrator;
use sqlx::{Connection, SqliteConnection, SqlitePool};
use thiserror::Error;

/// Colonnes de chaque table.
type Schema = BTreeMap<String, BTreeSet<String>>;

#[derive(Debug, Error)]
pub(super) enum LegacySchemaError {
    #[error(
        "elle vient d'une version trop ancienne de CyberLab (il manque {0}). Démarre une fois la dernière version de \
         l'application Next.js sur cette base pour la mettre à jour, puis relance ce serveur"
    )]
    TooOld(String),
    #[error(transparent)]
    Database(#[from] sqlx::Error),
}

/// Refuse une base jamais reprise dont une table n'a pas toutes les colonnes de la première migration.
pub(super) async fn check(
    pool: &SqlitePool,
    migrations: &Migrator,
) -> Result<(), LegacySchemaError> {
    let mut connection = pool.acquire().await?;
    let existing = read(&mut connection).await?;
    if existing.contains_key("_sqlx_migrations") {
        return Ok(());
    }
    let expected = first_schema(migrations).await?;
    let missing: Vec<String> = expected
        .iter()
        .filter_map(|(table, columns)| Some((table, columns.difference(existing.get(table)?))))
        .flat_map(|(table, columns)| columns.map(move |column| format!("{table}.{column}")))
        .collect();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(LegacySchemaError::TooOld(missing.join(", ")))
    }
}

/// Schéma que la première migration donne à une base neuve.
async fn first_schema(migrations: &Migrator) -> Result<Schema, sqlx::Error> {
    let mut connection = SqliteConnection::connect("sqlite::memory:").await?;
    if let Some(first) = migrations.iter().next() {
        sqlx::raw_sql(first.sql.clone())
            .execute(&mut connection)
            .await?;
    }
    read(&mut connection).await
}

async fn read(connection: &mut SqliteConnection) -> Result<Schema, sqlx::Error> {
    let columns: Vec<(String, String)> = sqlx::query_as(
        "SELECT tables.name, columns.name
         FROM sqlite_master AS tables, pragma_table_info(tables.name) AS columns
         WHERE tables.type = 'table'",
    )
    .fetch_all(connection)
    .await?;
    let mut schema = Schema::new();
    for (table, column) in columns {
        schema.entry(table).or_default().insert(column);
    }
    Ok(schema)
}
