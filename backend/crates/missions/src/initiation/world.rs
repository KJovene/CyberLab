use std::rc::Rc;

use cyberlab_engine::clock::SimClock;
use cyberlab_engine::events::GameEvent;
use cyberlab_engine::services::TcpService;
use cyberlab_engine::services::http::HttpService;
use cyberlab_engine::world::{
    Headers, Host, HostBuilder, HttpRequest, HttpResponse, ServiceContext, World, WorldError,
};

use super::{FLAG, PLAYER_IP, TARGET_IP};
use crate::accounts::parse_accounts;

pub(super) const ORDER_PATH: &str = "/home/recrue/mission.txt";
const USERS_PATH: &str = "/etc/webapp/users.conf";

/// La machine du joueur et le serveur web de Studio Pixel.
pub(super) fn create(clock: SimClock) -> Result<World, WorldError> {
    let player = HostBuilder::new(PLAYER_IP, "kali", "Kali GNU/Linux Rolling")
        .directory("/etc")
        .file(ORDER_PATH, include_str!("files/mission.txt"))
        .file("/etc/hosts", include_str!("files/hosts"));

    let website = HttpService::new("Apache httpd 2.4.52 ((Ubuntu))")
        .route("GET", "/login", |_, _| {
            html(200, include_str!("files/login.html"))
        })
        .route("POST", "/login", log_in);
    let ssh = TcpService::new(
        22,
        "ssh",
        "OpenSSH 8.9p1 Ubuntu 3ubuntu0.10 (Ubuntu Linux; protocol 2.0)",
    );
    let target = HostBuilder::new(TARGET_IP, "web01.studiopixel.local", "Ubuntu 22.04")
        .file("/var/www/html/index.html", include_str!("files/index.html"))
        .file(USERS_PATH, include_str!("files/users.conf"))
        .service(Rc::new(ssh))
        .service(Rc::new(website));

    World::new(clock, player, vec![target])
}

/// Formulaire de connexion à l'espace d'administration.
fn log_in(request: &HttpRequest, context: &mut ServiceContext<'_>) -> HttpResponse {
    let user = request.form_field("user").unwrap_or_default();
    let password = request.form_field("pass").unwrap_or_default();
    if !is_known(context.host(), user, password) {
        return html(401, include_str!("files/login_failed.html"));
    }
    let host = context.host().ip().to_owned();
    context.emit(GameEvent::LoginSuccess {
        host,
        service: "http".to_owned(),
        user: user.to_owned(),
        method: None,
    });
    html(200, &admin_page(user))
}

/// Les comptes sont relus à chaque connexion : le joueur pourra les corriger.
fn is_known(host: &Host, user: &str, password: &str) -> bool {
    let accounts = host.read_text(USERS_PATH).unwrap_or_default();
    parse_accounts(accounts).any(|account| account.accepts(user, password))
}

fn admin_page(user: &str) -> String {
    include_str!("files/admin.html")
        .replace("{flag}", FLAG)
        .replace("{user}", user)
}

fn html(status: u16, page: &str) -> HttpResponse {
    let mut headers = Headers::default();
    headers.set("Content-Type", "text/html; charset=UTF-8");
    HttpResponse::new(status, headers, page)
}
