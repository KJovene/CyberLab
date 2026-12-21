//! Assemblage du serveur : les seules lignes où les ports rencontrent leur implémentation.

use std::sync::Arc;

use axum::Router;
use cyberlab_application::ports::{
    Clock, PasswordHasher, ProgressRepository, ReplayRunner, RunRepository, SessionRepository,
    TokenGenerator, UserRepository,
};
use cyberlab_application::use_cases::{
    CurrentSession, ListMissions, LoadRun, Login, Logout, ResetRun, SaveRun,
};
use cyberlab_infrastructure::sqlite::{
    Database, SqliteProgress, SqliteRuns, SqliteSessions, SqliteUsers,
};
use cyberlab_infrastructure::{RandomTokens, ScryptPasswords, SystemClock, ThreadReplays};
use cyberlab_missions::registry;
use tokio::net::TcpListener;

use crate::config::{Config, PublicUrl};
use crate::routes;
use crate::session::SessionCookie;

/// Implémentation choisie pour chaque port.
pub struct Ports {
    pub users: Arc<dyn UserRepository>,
    pub sessions: Arc<dyn SessionRepository>,
    pub runs: Arc<dyn RunRepository>,
    pub progress: Arc<dyn ProgressRepository>,
    pub passwords: Arc<dyn PasswordHasher>,
    pub tokens: Arc<dyn TokenGenerator>,
    pub clock: Arc<dyn Clock>,
    pub replays: Arc<dyn ReplayRunner>,
}

impl Ports {
    pub fn production(database: &Database) -> Self {
        Self {
            users: Arc::new(SqliteUsers::new(database)),
            sessions: Arc::new(SqliteSessions::new(database)),
            runs: Arc::new(SqliteRuns::new(database)),
            progress: Arc::new(SqliteProgress::new(database)),
            passwords: Arc::new(ScryptPasswords::default()),
            tokens: Arc::new(RandomTokens),
            clock: Arc::new(SystemClock),
            replays: Arc::new(ThreadReplays::new(registry())),
        }
    }
}

/// Ce que les routes savent faire.
pub(crate) struct UseCases {
    pub(crate) login: Login,
    pub(crate) logout: Logout,
    pub(crate) current_session: CurrentSession,
    pub(crate) list_missions: ListMissions,
    pub(crate) load_run: LoadRun,
    pub(crate) save_run: SaveRun,
    pub(crate) reset_run: ResetRun,
    pub(crate) cookie: SessionCookie,
}

/// Toutes les routes, prêtes à servir.
pub fn router(ports: Ports, public_url: PublicUrl) -> Router {
    let missions = registry();
    let Ports {
        users,
        sessions,
        runs,
        progress,
        passwords,
        tokens,
        clock,
        replays,
    } = ports;
    let use_cases = UseCases {
        login: Login::new(
            users.clone(),
            sessions.clone(),
            passwords,
            tokens,
            clock.clone(),
        ),
        logout: Logout::new(sessions.clone()),
        current_session: CurrentSession::new(sessions, users, clock.clone()),
        list_missions: ListMissions::new(missions, progress),
        load_run: LoadRun::new(missions, runs.clone()),
        reset_run: ResetRun::new(missions, runs.clone()),
        save_run: SaveRun::new(missions, runs, replays, clock),
        cookie: SessionCookie::new(&public_url),
    };
    routes::router(Arc::new(use_cases), Arc::new(public_url))
}

/// Ouvre la base et sert les requêtes jusqu'à ce que `stop` se termine ; celles en cours vont alors à leur terme.
pub async fn serve(
    config: &Config,
    stop: impl Future<Output = ()> + Send + 'static,
) -> Result<(), Box<dyn std::error::Error>> {
    let database = Database::open(config.database_file()).await?;
    let router = router(Ports::production(&database), config.public_url().clone());
    let listener = TcpListener::bind(config.address()).await?;
    println!(
        "[cyberlab] Serveur prêt sur {} (site : {}).",
        listener.local_addr()?,
        config.public_url().origin()
    );
    axum::serve(listener, router)
        .with_graceful_shutdown(stop)
        .await?;
    database.close().await;
    println!("[cyberlab] Serveur arrêté.");
    Ok(())
}
