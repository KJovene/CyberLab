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
use tokio::sync::Notify;

use crate::app::{ALICE, App, ORIGIN, Player, RUN, post, solution};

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
    stalled.assert_refused(400, INTERRUPTED);
    assert_eq!(player.save(solution(1)).await.status, 200);

    let login = post("/api/auth/connexion").header(header::CONTENT_TYPE, "application/json");
    let login = app
        .send(login.body(stalled_body(&Arc::default())).unwrap())
        .await;
    login.assert_refused(400, INTERRUPTED);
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
