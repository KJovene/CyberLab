//! Arrêt du serveur, sur de vraies connexions (port choisi par le système).

use std::time::{Duration, Instant};

use cyberlab_api::composition::TimeLimits;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqliteConnection};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio::time::timeout;

use crate::app::{ALICE, App, ORIGIN, RUN, solution};
use crate::saves::HeldReplays;

const LONG: Duration = Duration::from_secs(20);

pub struct Running {
    address: std::net::SocketAddr,
    stop: oneshot::Sender<()>,
    server: JoinHandle<TempDir>,
}

impl Running {
    pub async fn start(app: App) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (stop, stopped) = oneshot::channel();
        let stopped = async move {
            stopped.await.unwrap();
        };
        let server = tokio::spawn(app.serve(listener, stopped));
        Self {
            address,
            stop,
            server,
        }
    }

    pub async fn send(&self, request: &str) -> TcpStream {
        let mut connection = TcpStream::connect(self.address).await.unwrap();
        connection.write_all(request.as_bytes()).await.unwrap();
        connection
    }
}

fn limits(shutdown: Duration) -> TimeLimits {
    TimeLimits {
        shutdown,
        ..TimeLimits::default()
    }
}

#[tokio::test]
async fn un_client_bloque_ne_retient_l_arret_que_le_temps_permis() {
    let limit = Duration::from_millis(300);
    let app = App::with_limits(ORIGIN, limits(limit), |_| {}).await;
    let running = Running::start(app).await;
    let stalled = running
        .send(
            "POST /api/auth/connexion HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n\
             Content-Length: 100\r\nExpect: 100-continue\r\n\r\n",
        )
        .await;
    let mut stalled = stalled;
    // Le serveur demande la suite : il est bien en train de lire le corps.
    let mut answer = [0; 12];
    stalled.read_exact(&mut answer).await.unwrap();
    assert_eq!(&answer, b"HTTP/1.1 100");

    let start = Instant::now();
    running.stop.send(()).unwrap();
    timeout(LONG, running.server).await.unwrap().unwrap();
    assert!(start.elapsed() >= limit);
}

#[tokio::test]
async fn sans_requete_en_cours_l_arret_est_immediat() {
    let app = App::with_limits(ORIGIN, limits(Duration::from_secs(3_600)), |_| {}).await;
    let running = Running::start(app).await;
    let mut idle = running
        .send("GET /api/health HTTP/1.1\r\nHost: x\r\n\r\n")
        .await;
    idle.read_exact(&mut [0; 12]).await.unwrap();
    running.stop.send(()).unwrap();
    timeout(LONG, running.server).await.unwrap().unwrap();
}

#[tokio::test]
async fn l_arret_attend_une_sauvegarde_dont_le_client_est_parti() {
    let replays = HeldReplays::new();
    let held = replays.clone();
    let app = App::with_limits(ORIGIN, limits(Duration::from_secs(3_600)), |ports| {
        ports.replays = std::sync::Arc::new(held);
    })
    .await;
    let cookie = app.player(ALICE).await.cookie;
    let running = Running::start(app).await;
    let body = format!(r#"{{"actions":{}}}"#, solution(5));
    let client = running
        .send(&format!(
            "PUT {RUN} HTTP/1.1\r\nHost: x\r\nCookie: {cookie}\r\nContent-Type: application/json\r\n\
             Content-Length: {}\r\n\r\n{body}",
            body.len()
        ))
        .await;
    timeout(LONG, replays.wait_for_start()).await.unwrap();
    drop(client);
    running.stop.send(()).unwrap();
    let mut server = running.server;
    let early = timeout(Duration::from_millis(300), &mut server).await;
    assert!(early.is_err(), "arrêt sans attendre la sauvegarde");

    replays.release();
    let folder = timeout(LONG, server).await.unwrap().unwrap();
    let options = SqliteConnectOptions::new().filename(folder.path().join("cyberlab.db"));
    let mut sql = SqliteConnection::connect_with(&options).await.unwrap();
    let captured: i64 = sqlx::query_scalar("SELECT sum(captured) FROM mission_runs")
        .fetch_one(&mut sql)
        .await
        .unwrap();
    assert_eq!(captured, 1);
}
