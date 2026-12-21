//! Onglet resté ouvert par un joueur pendant qu'un autre se connecte : l'en-tête `X-CyberLab-Player` dit à qui est la
//! partie envoyée, et le serveur ne touche pas à celle de l'autre.

use axum::body::Body;
use axum::http::{HeaderValue, Method, StatusCode, header};
use serde_json::{Value, json};

use crate::app::{ALICE, App, Player, RUN, Reply, ZOE, solution};
use crate::saves::HeldReplays;

async fn id_of(player: &Player<'_>) -> HeaderValue {
    let session = player.get("/api/session").await.body;
    HeaderValue::from_str(session["user"]["id"].as_str().unwrap()).unwrap()
}

/// Requête d'Alice, depuis un onglet qui annonce `players`.
async fn send(
    app: &App,
    alice: &Player<'_>,
    method: Method,
    players: &[HeaderValue],
    body: &Value,
) -> Reply {
    let mut request = alice
        .request(method, RUN)
        .header(header::CONTENT_TYPE, "application/json");
    for player in players {
        request = request.header("X-CyberLab-Player", player);
    }
    let request = request.body(Body::from(body.to_string()));
    app.send(request.unwrap()).await
}

#[track_caller]
fn assert_other_player(reply: &Reply) {
    let expected = json!({
        "error": "Tu es connecté avec un autre compte.",
        "code": "other-player",
    });
    assert_eq!(
        (reply.status, &reply.body),
        (StatusCode::CONFLICT, &expected)
    );
}

#[tokio::test]
async fn la_partie_d_un_autre_joueur_reste_intacte() {
    let app = App::start().await;
    let (alice, zoe) = (app.player(ALICE).await, app.player(ZOE).await);
    let (own, other) = (id_of(&alice).await, id_of(&zoe).await);
    let malformed = HeaderValue::from_bytes(b"\xff\xfe").unwrap();
    let before = alice.get(RUN).await.body;
    let run = json!({ "actions": solution(1) });
    for players in [
        vec![other.clone()],
        vec![HeaderValue::from_static("")],
        vec![malformed],
        vec![own, other],
    ] {
        for method in [Method::PUT, Method::DELETE] {
            assert_other_player(&send(&app, &alice, method, &players, &run).await);
        }
        assert_eq!(alice.get(RUN).await.body, before);
    }
}

#[tokio::test]
async fn le_meme_joueur_ou_un_en_tete_absent_est_accepte() {
    let app = App::start().await;
    let alice = app.player(ALICE).await;
    let run = json!({ "actions": solution(1) });
    for players in [vec![id_of(&alice).await], vec![]] {
        let saved = send(&app, &alice, Method::PUT, &players, &run).await;
        assert_eq!(saved.status, 200);
        assert_eq!(alice.get(RUN).await.body["actions"], solution(1));
        let erased = send(&app, &alice, Method::DELETE, &players, &run).await;
        assert_eq!(erased.status, 204);
        assert_eq!(alice.get(RUN).await.body, Value::Null);
    }
}

#[tokio::test]
async fn le_refus_vient_avant_la_place_de_sauvegarde_et_la_lecture_du_corps() {
    let replays = HeldReplays::new();
    let app = App::with_replays(replays.clone()).await;
    let alice = app.player(ALICE).await;
    let stranger = [HeaderValue::from_static("quelqu-un-d-autre")];
    let old_tab = async {
        replays.wait_for_start().await;
        let not_a_run = json!("pas une partie");
        let refused = send(&app, &alice, Method::PUT, &stranger, &not_a_run).await;
        assert_other_player(&refused);
        replays.release();
    };
    let (saved, ()) = tokio::join!(alice.save(solution(1)), old_tab);
    assert_eq!(saved.status, 200);
}
