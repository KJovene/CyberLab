//! Envois qui n'arrivent jamais au bout.

use std::io;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::{Method, Request, header};
use cyberlab_api::composition::TimeLimits;
use futures_util::StreamExt;
use futures_util::stream;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Notify;
use tokio::time::timeout;

use crate::app::{ALICE, App, ORIGIN, Player, RUN, post, solution};
use crate::shutdown::Running;

const INTERRUPTED: &str = "Requête interrompue ou illisible.";

/// Corps dont seul le début arrive, au moment où le serveur commence à le lire (`reading`).
fn stalled_body(reading: &Arc<Notify>) -> Body {
    let reading = reading.clone();
    let start = stream::once(async move {
        reading.notify_one();
        Ok::<_, io::Error>(r#"{"actions":["#)
    });
    Body::from_stream(start.chain(stream::pending()))
}

fn stalled_save(player: &Player<'_>, reading: &Arc<Notify>) -> Request<Body> {
    player
        .request(Method::PUT, RUN)
        .header(header::CONTENT_TYPE, "application/json")
        .body(stalled_body(reading))
        .unwrap()
}

#[tokio::test]
async fn un_envoi_bloque_est_abandonne_et_rend_la_place_du_joueur() {
    let limits = TimeLimits {
        body: Duration::from_millis(100),
        ..TimeLimits::default()
    };
    let app = App::with_limits(ORIGIN, limits, |_| {}).await;
    let player = app.player(ALICE).await;
    let stalled = app.send(stalled_save(&player, &Arc::default())).await;
    // 408 et non 400, que l'interface lit comme une partie refusée pour de bon : elle peut réessayer.
    stalled.assert_refused(408, INTERRUPTED);
    assert_eq!(player.save(solution(1)).await.status, 200);

    let login = post("/api/auth/connexion").header(header::CONTENT_TYPE, "application/json");
    let login = app
        .send(login.body(stalled_body(&Arc::default())).unwrap())
        .await;
    login.assert_refused(408, INTERRUPTED);
}

/// Réponse du serveur à un corps envoyé tel quel, puis à la fin de l'envoi.
async fn answer_to(running: &Running, body: &str) -> String {
    let mut connection = running
        .send(&format!(
            "POST /api/auth/connexion HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n{body}"
        ))
        .await;
    connection.shutdown().await.unwrap();
    let mut answer = Vec::new();
    let read = timeout(Duration::from_secs(10), connection.read_to_end(&mut answer)).await;
    read.unwrap().unwrap();
    String::from_utf8(answer).unwrap()
}

#[tokio::test]
async fn un_envoi_coupe_ou_mal_decoupe_reste_une_requete_illisible() {
    let running = Running::start(App::start().await).await;
    for body in [
        // Le client s'arrête avant la longueur annoncée.
        "Content-Length: 100\r\n\r\n{",
        // Taille de morceau qui n'est pas un nombre.
        "Transfer-Encoding: chunked\r\n\r\nzz\r\n{}\r\n0\r\n\r\n",
    ] {
        let answer = answer_to(&running, body).await;
        assert!(answer.starts_with("HTTP/1.1 400 "), "{answer}");
        assert!(answer.contains(INTERRUPTED), "{answer}");
    }
}

#[tokio::test]
async fn la_place_du_joueur_est_prise_avant_la_fin_de_l_envoi() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let reading = Arc::new(Notify::new());
    let other_tab = async {
        reading.notified().await;
        player.save(json!([])).await
    };
    let refused = tokio::select! {
        reply = app.send(stalled_save(&player, &reading)) => {
            panic!("réponse inattendue : {}", reply.body)
        }
        reply = other_tab => reply,
    };
    refused.assert_refused(429, "Une sauvegarde est déjà en cours.");
    // L'envoi abandonné par son client rend aussitôt la place.
    assert_eq!(player.save(json!([])).await.status, 200);
}

#[test]
fn les_durees_par_defaut_sont_celles_decidees() {
    let limits = TimeLimits::default();
    assert_eq!(limits.body, Duration::from_secs(30));
    assert!(limits.shutdown < Duration::from_secs(9));
}
