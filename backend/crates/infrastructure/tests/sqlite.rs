//! Dépôts SQLite : mêmes contrats que les versions en mémoire, et reprise d'une base de l'application Next.js.

#![allow(clippy::unwrap_used)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use cyberlab_application::domain::{
    Credentials, RunCommit, RunKey, RunScore, Session, SessionToken, Timestamp, UserId,
};
use cyberlab_application::ports::{CommitError, RunRepository, SessionRepository, UserRepository};
use cyberlab_application::testing::contracts::{self, alice, bob};
use cyberlab_engine::game::{CapturedRun, ScoringRules};
use cyberlab_infrastructure::sqlite::{
    Database, SqliteProgress, SqliteRuns, SqliteSessions, SqliteUsers,
};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{AssertSqlSafe, Connection, Row, SqliteConnection};
use tempfile::TempDir;

const LEGACY_DB: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/legacy.db");
const TABLES: [&str; 9] = [
    "user",
    "account",
    "session",
    "verification",
    "mission_runs",
    "mission_progress",
    "user_files",
    "user_library_state",
    "user_settings",
];

/// Dossier effacé à la fin du test.
struct Sandbox {
    folder: TempDir,
}

impl Sandbox {
    fn new() -> Self {
        Self {
            folder: tempfile::tempdir().unwrap(),
        }
    }

    fn with_legacy_db() -> Self {
        let sandbox = Self::new();
        std::fs::copy(LEGACY_DB, sandbox.file()).unwrap();
        sandbox
    }

    fn file(&self) -> PathBuf {
        self.folder.path().join("cyberlab.db")
    }

    async fn migrate(&self) {
        Database::open(&self.file()).await.unwrap().close().await;
    }

    async fn connect(&self) -> SqliteConnection {
        connect(&self.file()).await
    }
}

async fn connect(file: &Path) -> SqliteConnection {
    let options = SqliteConnectOptions::new().filename(file);
    SqliteConnection::connect_with(&options).await.unwrap()
}

/// Base neuve avec les comptes attendus par les contrats.
async fn database_with_accounts(sandbox: &Sandbox) -> Database {
    let database = Database::open(&sandbox.file()).await.unwrap();
    let mut connection = sandbox.connect().await;
    for account in [alice(), bob()] {
        insert_account(&mut connection, &account).await;
    }
    database
}

async fn insert_account(connection: &mut SqliteConnection, account: &Credentials) {
    let Credentials {
        user,
        password_hash,
    } = account;
    sqlx::query(
        "INSERT INTO user (id, name, email, username, display_username) VALUES (?1, ?2, ?3, lower(?2), ?2)",
    )
    .bind(user.id.as_str())
    .bind(&user.username)
    .bind(&user.email)
    .execute(&mut *connection)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO account (id, account_id, provider_id, user_id, password)
         VALUES (?1, ?1, 'credential', ?1, ?2)",
    )
    .bind(user.id.as_str())
    .bind(password_hash.as_str())
    .execute(connection)
    .await
    .unwrap();
}

/// Contenu d'une table, une ligne de texte par ligne.
async fn dump(connection: &mut SqliteConnection, table: &str) -> Vec<String> {
    let columns: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info(?)")
        .bind(table)
        .fetch_all(&mut *connection)
        .await
        .unwrap();
    assert!(!columns.is_empty(), "table {table} absente");
    let values: Vec<String> = columns
        .iter()
        .map(|name| format!("quote({name})"))
        .collect();
    let rows = format!(
        "SELECT {} FROM {table} ORDER BY rowid",
        values.join(" || ',' || ")
    );
    sqlx::query_scalar(AssertSqlSafe(rows))
        .fetch_all(connection)
        .await
        .unwrap()
}

/// Colonnes, index et clés étrangères d'une table.
async fn structure(connection: &mut SqliteConnection, table: &str) -> Vec<String> {
    let mut lines = Vec::new();
    for query in [
        "SELECT cid || name || type || [notnull] || coalesce(dflt_value, '-') || pk FROM pragma_table_info(?)",
        "SELECT list.name || [unique] || origin || partial || seqno || info.name
         FROM pragma_index_list(?) list, pragma_index_info(list.name) info ORDER BY 1",
        "SELECT [table] || [from] || [to] || on_update || on_delete FROM pragma_foreign_key_list(?)",
    ] {
        let rows = sqlx::query(query)
            .bind(table)
            .fetch_all(&mut *connection)
            .await
            .unwrap();
        lines.extend(rows.iter().map(|row| row.get::<String, _>(0)));
    }
    lines
}

#[tokio::test]
async fn les_depots_sqlite_respectent_les_contrats() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    contracts::users(&SqliteUsers::new(&database)).await;
    contracts::sessions(&SqliteSessions::new(&database)).await;
    contracts::runs(&SqliteRuns::new(&database), &SqliteProgress::new(&database)).await;
}

#[tokio::test]
async fn une_base_neuve_a_exactement_le_schema_actuel() {
    let sandbox = Sandbox::new();
    sandbox.migrate().await;
    let mut created = sandbox.connect().await;
    let legacy = Sandbox::with_legacy_db();
    let mut expected = legacy.connect().await;
    for table in TABLES {
        let columns = structure(&mut created, table).await;
        assert!(!columns.is_empty(), "{table}");
        assert_eq!(columns, structure(&mut expected, table).await, "{table}");
    }
}

#[tokio::test]
async fn la_migration_d_une_base_existante_ne_vide_que_les_sessions() {
    let sandbox = Sandbox::with_legacy_db();
    let mut connection = sandbox.connect().await;
    // La base d'essai n'a ni fichier ni réglage : on en ajoute, pour vérifier qu'ils restent.
    for statement in [
        "INSERT INTO user_files (user_id, path, content, language) SELECT id, 'a.py', 'print(1)', 'python' FROM user",
        "INSERT INTO user_library_state SELECT id, 12 FROM user",
        "INSERT INTO user_settings (user_id, theme) SELECT id, 'nuit' FROM user",
    ] {
        sqlx::query(statement)
            .execute(&mut connection)
            .await
            .unwrap();
    }
    let kept = TABLES
        .into_iter()
        .filter(|table| *table != "session")
        .chain(["__drizzle_migrations"]);
    let mut before = Vec::new();
    for table in kept.clone() {
        before.push((
            table,
            structure(&mut connection, table).await,
            dump(&mut connection, table).await,
        ));
    }
    assert_eq!(dump(&mut connection, "session").await.len(), 2);

    sandbox.migrate().await;
    for (table, structure_before, content_before) in &before {
        assert_eq!(&structure(&mut connection, table).await, structure_before);
        assert_eq!(
            &dump(&mut connection, table).await,
            content_before,
            "{table}"
        );
    }
    let has_content = |name| {
        before
            .iter()
            .any(|(table, _, rows)| *table == name && rows.len() == 2)
    };
    assert!(has_content("mission_runs") && has_content("user_files"));
    assert!(dump(&mut connection, "session").await.is_empty());
}

#[tokio::test]
async fn un_second_demarrage_garde_les_sessions() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    let digest = SessionToken::new("jeton").digest();
    let session = Session::opened(alice().user.id, Timestamp::from_ms(0));
    SqliteSessions::new(&database)
        .create(&digest, &session, session.expires_at)
        .await
        .unwrap();
    database.close().await;

    let reopened = Database::open(&sandbox.file()).await.unwrap();
    let found = SqliteSessions::new(&reopened).find(&digest).await.unwrap();
    assert_eq!(found, Some(session));
}

#[tokio::test]
async fn seule_l_empreinte_du_jeton_est_enregistree() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    let session = Session::opened(alice().user.id, Timestamp::from_ms(0));
    let token = SessionToken::new("abc");
    SqliteSessions::new(&database)
        .create(&token.digest(), &session, session.expires_at)
        .await
        .unwrap();
    let rows = dump(&mut sandbox.connect().await, "session").await;
    assert!(rows[0].contains(token.digest().as_str()), "{rows:?}");
    assert!(!rows[0].contains("'abc'"), "{rows:?}");
}

#[tokio::test]
async fn un_compte_sans_mot_de_passe_n_a_pas_de_quoi_se_connecter() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    let users = SqliteUsers::new(&database);
    let mut connection = sandbox.connect().await;
    for change in [
        "UPDATE account SET password = NULL WHERE user_id = 'alice'",
        "UPDATE account SET provider_id = 'github' WHERE user_id = 'bob'",
    ] {
        sqlx::query(change).execute(&mut connection).await.unwrap();
    }
    for email in ["alice@example.test", "bob@example.test"] {
        assert_eq!(users.credentials(email).await.unwrap(), None, "{email}");
    }
    assert!(users.find(&UserId::new("alice")).await.unwrap().is_some());
}

#[tokio::test]
async fn un_journal_illisible_reste_intact_dans_la_base() {
    let sandbox = Sandbox::with_legacy_db();
    let database = Database::open(&sandbox.file()).await.unwrap();
    let mut connection = sandbox.connect().await;
    sqlx::query("UPDATE mission_runs SET actions = '[oups'")
        .execute(&mut connection)
        .await
        .unwrap();
    let before = dump(&mut connection, "mission_runs").await;
    let user_id: String = sqlx::query_scalar("SELECT id FROM user LIMIT 1")
        .fetch_one(&mut connection)
        .await
        .unwrap();
    let key = RunKey {
        user_id: UserId::new(user_id),
        mission_id: "initiation".to_owned(),
    };
    let run = SqliteRuns::new(&database).find(&key).await.unwrap();
    assert_eq!(run.unwrap().actions, None);
    assert_eq!(dump(&mut connection, "mission_runs").await, before);
}

#[tokio::test]
async fn une_base_trop_ancienne_est_refusee_sans_etre_modifiee() {
    let sandbox = Sandbox::with_legacy_db();
    let mut connection = sandbox.connect().await;
    // Une table absente sera créée ; une colonne absente ne peut pas l'être.
    for change in [
        "DROP TABLE user_settings",
        "ALTER TABLE mission_progress DROP COLUMN hardening_count",
        "ALTER TABLE mission_runs DROP COLUMN schema_version",
    ] {
        sqlx::query(change).execute(&mut connection).await.unwrap();
    }
    let error = Database::open(&sandbox.file()).await.unwrap_err();
    let message = error.to_string();
    let missing = "(il manque mission_progress.hardening_count, mission_runs.schema_version)";
    assert!(message.contains(missing), "{message}");
    assert_eq!(dump(&mut connection, "session").await.len(), 2);
    let tables: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sqlite_master WHERE name IN ('_sqlx_migrations', 'user_settings')",
    )
    .fetch_one(&mut connection)
    .await
    .unwrap();
    assert_eq!(tables, 0);
}

#[tokio::test]
async fn une_table_absente_d_une_base_existante_est_creee() {
    let sandbox = Sandbox::with_legacy_db();
    let mut connection = sandbox.connect().await;
    sqlx::query("DROP TABLE user_settings")
        .execute(&mut connection)
        .await
        .unwrap();
    sandbox.migrate().await;
    assert!(dump(&mut connection, "user_settings").await.is_empty());
    // Une base déjà reprise n'est plus comparée au schéma de départ.
    sqlx::query("ALTER TABLE user_files DROP COLUMN language")
        .execute(&mut connection)
        .await
        .unwrap();
    sandbox.migrate().await;
}

fn initiation(user: &str) -> RunKey {
    RunKey {
        user_id: UserId::new(user),
        mission_id: "initiation".to_owned(),
    }
}

/// Partie réussie, prête à être enregistrée.
fn captured_run(user: &str, expected_start: Option<Timestamp>) -> RunCommit {
    RunCommit {
        key: initiation(user),
        expected_start,
        started_at: Timestamp::from_ms(1_000),
        updated_at: Timestamp::from_ms(2_000),
        actions: Vec::new(),
        score: RunScore {
            done: 5,
            total: 5,
            captured: true,
            hints_used: 0,
        },
        captured_run: Some(CapturedRun::new(0, Vec::new(), None)),
        rules: ScoringRules::new(100, Vec::new(), 0),
    }
}

#[tokio::test]
async fn la_partie_et_la_progression_s_enregistrent_ensemble_ou_pas_du_tout() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    let mut connection = sandbox.connect().await;
    let broken = "CREATE TRIGGER panne BEFORE INSERT ON mission_progress
                  BEGIN SELECT raise(ABORT, 'panne'); END";
    sqlx::query(broken).execute(&mut connection).await.unwrap();
    let runs = SqliteRuns::new(&database);
    let error = runs.commit(captured_run("alice", None)).await.unwrap_err();
    assert!(matches!(error, CommitError::Technical(_)));
    assert!(dump(&mut connection, "mission_runs").await.is_empty());

    sqlx::query("DROP TRIGGER panne")
        .execute(&mut connection)
        .await
        .unwrap();
    runs.commit(captured_run("alice", None)).await.unwrap();
    assert_eq!(dump(&mut connection, "mission_runs").await.len(), 1);
    assert_eq!(dump(&mut connection, "mission_progress").await.len(), 1);
}

/// Un effacement insistant, lancé de plus en plus tard, finit par tomber à chaque étape de l'enregistrement.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn une_partie_effacee_au_moment_de_l_enregistrement_ne_revient_jamais() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    let runs = Arc::new(SqliteRuns::new(&database));
    let impatient = SqliteConnectOptions::new()
        .filename(sandbox.file())
        .busy_timeout(Duration::ZERO);
    let mut connection = SqliteConnection::connect_with(&impatient).await.unwrap();
    let start = Some(Timestamp::from_ms(1_000));
    for round in 0..300 {
        runs.commit(captured_run("alice", None)).await.unwrap();
        let saving = runs.clone();
        let started = Instant::now();
        let save = tokio::spawn(async move { saving.commit(captured_run("alice", start)).await });
        while started.elapsed() < Duration::from_micros(3 * round) {
            std::hint::spin_loop();
        }
        let mut deleted = 0;
        loop {
            let is_last = save.is_finished();
            let delete = sqlx::query("DELETE FROM mission_runs").execute(&mut connection);
            // En échec si l'enregistrement tient la base : on recommence aussitôt.
            deleted += delete.await.map_or(0, |result| result.rows_affected());
            if is_last {
                break;
            }
        }
        let saved = save.await.unwrap();
        assert!(
            matches!(saved, Ok(_) | Err(CommitError::Restarted)),
            "{saved:?}"
        );
        // Deux lignes effacées : la partie serait revenue après un premier effacement.
        assert_eq!(deleted, 1, "tour {round}");
    }
}

#[tokio::test]
async fn la_base_refuse_un_compte_inconnu_et_se_lit_pendant_une_ecriture() {
    let sandbox = Sandbox::new();
    let database = database_with_accounts(&sandbox).await;
    let runs = SqliteRuns::new(&database);
    // Clés étrangères vérifiées.
    let error = runs.commit(captured_run("eve", None)).await.unwrap_err();
    assert!(matches!(error, CommitError::Technical(_)));

    // Journal WAL : une écriture en cours ne bloque pas les lectures.
    let mut connection = sandbox.connect().await;
    let mode: String = sqlx::query_scalar("PRAGMA journal_mode")
        .fetch_one(&mut connection)
        .await
        .unwrap();
    assert_eq!(mode, "wal");
}
