//! Assemblage du serveur : les seules lignes où les ports rencontrent leur implémentation.

use std::sync::Arc;
use std::time::Duration;
use std::{future, io};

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
use tokio::sync::oneshot;
use tokio::time;
use tokio_util::task::TaskTracker;

use crate::body::BodyReader;
use crate::config::{Config, PublicUrl};
use crate::routes;
use crate::session::SessionCookie;

const DATABASE_CLOSE_LIMIT: Duration = Duration::from_secs(1);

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

/// Durées à ne pas dépasser.
#[derive(Debug, Clone, Copy)]
pub struct TimeLimits {
    /// Envoi du corps d'une requête. Un envoi bloqué occuperait sinon sans fin la place de sauvegarde du joueur.
    pub body: Duration,
    /// Fin des requêtes et des sauvegardes en cours après une demande d'arrêt. Docker tue le programme au bout de 10 s.
    pub shutdown: Duration,
}

impl Default for TimeLimits {
    fn default() -> Self {
        Self {
            body: Duration::from_secs(30),
            shutdown: Duration::from_secs(8),
        }
    }
}

/// Ce dont les routes ont besoin.
pub(crate) struct AppState {
    pub(crate) login: Login,
    pub(crate) logout: Logout,
    pub(crate) current_session: CurrentSession,
    pub(crate) list_missions: ListMissions,
    pub(crate) load_run: LoadRun,
    pub(crate) save_run: SaveRun,
    pub(crate) reset_run: ResetRun,
    pub(crate) cookie: SessionCookie,
    pub(crate) bodies: BodyReader,
    /// Sauvegardes en cours, qui continuent même si le joueur ferme son onglet.
    pub(crate) saves: TaskTracker,
}

/// Serveur assemblé, prêt à recevoir des requêtes.
pub struct Application {
    router: Router,
    saves: TaskTracker,
    shutdown_limit: Duration,
}

impl Application {
    pub fn new(ports: Ports, public_url: PublicUrl, limits: TimeLimits) -> Self {
        let missions = registry();
        let saves = TaskTracker::new();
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
        let state = AppState {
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
            bodies: BodyReader::new(limits.body),
            saves: saves.clone(),
        };
        Self {
            router: routes::router(Arc::new(state), Arc::new(public_url)),
            saves,
            shutdown_limit: limits.shutdown,
        }
    }

    pub fn router(&self) -> Router {
        self.router.clone()
    }

    /// Sert les requêtes jusqu'à ce que `stop` se termine, puis laisse aux requêtes et aux sauvegardes en cours le temps
    /// de finir, dans la limite fixée.
    pub async fn serve(
        self,
        listener: TcpListener,
        stop: impl Future<Output = ()> + Send + 'static,
    ) -> io::Result<()> {
        let (announce, stopping) = oneshot::channel();
        let server = axum::serve(listener, self.router).with_graceful_shutdown(async move {
            stop.await;
            // Sans effet si le serveur s'est déjà arrêté de lui-même.
            let _ = announce.send(());
        });
        let finished = async {
            server.await?;
            self.saves.close();
            self.saves.wait().await;
            Ok(())
        };
        let too_late = async {
            if stopping.await.is_err() {
                future::pending::<()>().await;
            }
            time::sleep(self.shutdown_limit).await;
        };
        tokio::select! {
            result = finished => result,
            () = too_late => {
                eprintln!("[cyberlab] Arrêt sans attendre les dernières requêtes.");
                Ok(())
            }
        }
    }
}

/// Ouvre la base et sert les requêtes jusqu'à ce que `stop` se termine.
pub async fn serve(
    config: &Config,
    stop: impl Future<Output = ()> + Send + 'static,
) -> Result<(), Box<dyn std::error::Error>> {
    let database = Database::open(config.database_file()).await?;
    let application = Application::new(
        Ports::production(&database),
        config.public_url().clone(),
        TimeLimits::default(),
    );
    let listener = TcpListener::bind(config.address()).await?;
    println!(
        "[cyberlab] Serveur prêt sur {} (site : {}).",
        listener.local_addr()?,
        config.public_url().origin()
    );
    application.serve(listener, stop).await?;
    // Une requête abandonnée peut encore tenir la base : chaque écriture est entière ou absente, rien n'est perdu.
    let _ = time::timeout(DATABASE_CLOSE_LIMIT, database.close()).await;
    println!("[cyberlab] Serveur arrêté.");
    Ok(())
}
