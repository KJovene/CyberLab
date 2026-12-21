use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, to_bytes};
use axum::http::request::Builder;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use cyberlab_api::composition::{Application, Ports, TimeLimits};
use cyberlab_api::config::PublicUrl;
use cyberlab_application::ports::ReplayRunner;
use cyberlab_infrastructure::sqlite::Database;
use serde_json::{Value, json};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqliteConnection};
use tempfile::TempDir;
use tokio::net::TcpListener;
use tokio::time::timeout;
use tower::ServiceExt;

pub const ORIGIN: &str = "http://localhost:3000";
pub const RUN: &str = "/api/missions/initiation/run";
pub const COOKIE_NAME: &str = "cyberlab.session_token";

/// Comptes de `tools/corpus/fixtureDb.ts`.
pub const ALICE: (&str, &str) = ("alice@example.test", "Corpus-Etape1!");
pub const ZOE: (&str, &str) = ("zoe@example.test", "Pâte-à-crêpes-①");

pub const SOLUTION: [&str; 5] = [
    "cat mission.txt",
    "nmap 10.10.0.10",
    "curl http://10.10.0.10/",
    r#"curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login"#,
    "submit CYBERLAB{premier_contact_reussi}",
];

/// Actions des `count` premières lignes de la solution.
pub fn solution(count: usize) -> Value {
    let lines = SOLUTION[..count].iter();
    lines
        .map(|line| json!({ "type": "cmd", "line": line }))
        .collect()
}

pub struct App {
    folder: TempDir,
    application: Application,
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    /// `null` si le corps est vide.
    pub body: Value,
}

impl App {
    pub async fn start() -> Self {
        Self::with(ORIGIN, |_| {}).await
    }

    pub async fn with_replays(replays: impl ReplayRunner + 'static) -> Self {
        Self::with(ORIGIN, |ports| ports.replays = Arc::new(replays)).await
    }

    /// `change` remplace les ports que le test veut contrôler.
    pub async fn with(public_url: &str, change: impl FnOnce(&mut Ports)) -> Self {
        Self::with_limits(public_url, TimeLimits::default(), change).await
    }

    pub async fn with_limits(
        public_url: &str,
        limits: TimeLimits,
        change: impl FnOnce(&mut Ports),
    ) -> Self {
        let folder = tempfile::tempdir().unwrap();
        let legacy = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/legacy.db");
        let file = folder.path().join("cyberlab.db");
        std::fs::copy(legacy, &file).unwrap();
        let database = Database::open(&file).await.unwrap();
        let mut ports = Ports::production(&database);
        change(&mut ports);
        Self {
            folder,
            application: Application::new(ports, PublicUrl::parse(public_url).unwrap(), limits),
        }
    }

    /// Sert de vraies connexions jusqu'à `stop`. Le dossier de la base est rendu : il s'efface avec sa valeur.
    pub async fn serve(
        self,
        listener: TcpListener,
        stop: impl Future<Output = ()> + Send + 'static,
    ) -> TempDir {
        self.application.serve(listener, stop).await.unwrap();
        self.folder
    }

    /// Accès direct à la base, pour la préparer ou la vérifier.
    pub async fn sql(&self) -> SqliteConnection {
        let file: PathBuf = self.folder.path().join("cyberlab.db");
        let options = SqliteConnectOptions::new().filename(file);
        SqliteConnection::connect_with(&options).await.unwrap()
    }

    pub async fn execute(&self, statement: &'static str) {
        let mut connection = self.sql().await;
        sqlx::query(statement)
            .execute(&mut connection)
            .await
            .unwrap();
    }

    pub async fn send(&self, request: Request<Body>) -> Reply {
        let response = self.application.router().oneshot(request);
        // Un test en échec s'arrête au lieu d'attendre sans fin.
        let response = timeout(Duration::from_secs(20), response).await;
        let response = response.expect("réponse en moins de 20 secondes").unwrap();
        let (parts, body) = response.into_parts();
        let bytes = to_bytes(body, usize::MAX).await.unwrap();
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).expect("réponse en JSON")
        };
        Reply {
            status: parts.status,
            headers: parts.headers,
            body,
        }
    }

    pub async fn log_in(&self, (email, password): (&str, &str)) -> Reply {
        let body = json!({ "email": email, "password": password });
        let request = post("/api/auth/connexion").header(header::CONTENT_TYPE, "application/json");
        let request = request.body(Body::from(body.to_string())).unwrap();
        self.send(request).await
    }

    /// Connecte un joueur.
    pub async fn player(&self, account: (&str, &str)) -> Player<'_> {
        let reply = self.log_in(account).await;
        assert_eq!(reply.status, StatusCode::OK);
        let cookie = reply.set_cookie().unwrap();
        let cookie = cookie.split(';').next().unwrap().to_owned();
        Player { app: self, cookie }
    }
}

impl Reply {
    pub fn set_cookie(&self) -> Option<&str> {
        let cookie = self.headers.get(header::SET_COOKIE)?;
        Some(cookie.to_str().unwrap())
    }

    #[track_caller]
    pub fn assert_refused(&self, status: u16, message: &str) {
        assert_eq!(self.status, status, "{}", self.body);
        assert_eq!(self.body, json!({ "error": message }));
    }
}

/// Navigateur d'un joueur connecté.
pub struct Player<'a> {
    app: &'a App,
    pub cookie: String,
}

impl Player<'_> {
    pub fn request(&self, method: Method, path: &str) -> Builder {
        let request = Request::builder().method(method).uri(path);
        request.header(header::COOKIE, &self.cookie)
    }

    pub async fn get(&self, path: &str) -> Reply {
        let request = self.request(Method::GET, path).body(Body::empty());
        self.app.send(request.unwrap()).await
    }

    pub async fn delete(&self, path: &str) -> Reply {
        let request = self.request(Method::DELETE, path).body(Body::empty());
        self.app.send(request.unwrap()).await
    }

    pub async fn put(&self, path: &str, body: impl ToString) -> Reply {
        let request = self
            .request(Method::PUT, path)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()));
        self.app.send(request.unwrap()).await
    }

    pub async fn save(&self, actions: Value) -> Reply {
        self.put(RUN, json!({ "actions": actions })).await
    }
}

pub fn get(path: &str) -> Request<Body> {
    Request::builder().uri(path).body(Body::empty()).unwrap()
}

pub fn post(path: &str) -> Builder {
    Request::builder().method(Method::POST).uri(path)
}
