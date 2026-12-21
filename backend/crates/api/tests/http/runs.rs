use axum::body::Body;
use axum::http::{Method, header};
use serde_json::{Value, json};

use crate::app::{ALICE, App, RUN, ZOE, solution};

const INVALID_ACTIONS: &str = "Actions invalides (commande de 500 caractères au maximum).";
const TOO_BIG: &str = "Requête trop volumineuse.";
/// Même plafond que l'application actuelle (`MAX_RUN_BODY_BYTES`).
const MAX_BODY_BYTES: usize = 16_129_024;

fn cmd(line: &str) -> Value {
    json!({ "type": "cmd", "line": line })
}

#[tokio::test]
async fn les_parties_existantes_se_relisent() {
    let app = App::start().await;
    let alice = app.player(ALICE).await.get(RUN).await;
    assert_eq!(alice.status, 200);
    assert_eq!(
        alice.body,
        json!({
            "readable": true,
            "actions": solution(3),
            "startedAt": "2026-12-08T13:32:00.000Z",
        })
    );

    // L'action d'une version future, au milieu de la partie de Zoé, survit à une relecture puis à une sauvegarde.
    let zoe = app.player(ZOE).await;
    let mut run = zoe.get(RUN).await.body;
    let foreign = json!({
        "type": "note-future",
        "texte": "à relire 🔑",
        "details": { "ligne": 3, "epingle": true, "etiquettes": ["é", null] },
    });
    assert_eq!(run["actions"][2], foreign);
    let actions = run["actions"].as_array_mut().unwrap();
    actions.push(cmd("curl http://10.10.0.10/"));
    let saved = zoe.save(run["actions"].clone()).await;
    assert_eq!(
        saved.body,
        json!({
            "done": 3, "total": 5, "captured": false, "hintsUsed": 1, "xpEarned": 0,
            "startedAt": "2026-12-10T20:00:00.000Z",
        })
    );
    assert_eq!(zoe.get(RUN).await.body, run);
}

#[tokio::test]
async fn une_partie_s_enregistre_se_relit_et_s_efface() {
    let app = App::start().await;
    let player = app.player(ZOE).await;
    for _ in 0..2 {
        let reply = player.delete(RUN).await;
        assert_eq!((reply.status.as_u16(), reply.body), (204, Value::Null));
    }
    let empty = player.get(RUN).await;
    assert_eq!((empty.status.as_u16(), empty.body), (200, Value::Null));

    let sent = json!({
        "actions": solution(5), "startedAt": "2026-12-20T10:00:00.123Z",
        // Rien de ce que le navigateur annonce ne compte.
        "captured": false, "xp": 9999, "xpEarned": 9999, "done": 0,
    });
    let saved = player.put(RUN, sent).await;
    assert_eq!(saved.status, 200);
    assert_eq!(
        saved.body,
        json!({
            "done": 5, "total": 5, "captured": true, "hintsUsed": 0, "xpEarned": 100,
            "startedAt": "2026-12-20T10:00:00.123Z",
        })
    );
    assert_eq!(player.get(RUN).await.body["actions"], solution(5));
}

#[tokio::test]
async fn un_resultat_annonce_est_ignore_et_la_progression_ne_diminue_pas() {
    let app = App::start().await;
    let zoe = app.player(ZOE).await;
    let sent = json!({ "actions": solution(1), "captured": true, "xpEarned": 9999, "done": 5 });
    let saved = zoe.put(RUN, sent).await.body;
    assert_eq!(saved["captured"], false);
    assert_eq!((&saved["done"], &saved["xpEarned"]), (&json!(1), &json!(0)));

    // Alice avait 90 XP : une partie en cours n'y change rien, une meilleure partie l'améliore.
    let alice = app.player(ALICE).await;
    assert_eq!(alice.save(solution(1)).await.body["xpEarned"], 90);
    assert_eq!(alice.save(solution(5)).await.body["xpEarned"], 100);
    let mut with_hints = vec![json!({ "type": "hint" }); 3];
    with_hints.extend(solution(5).as_array().unwrap().clone());
    let worse = alice.save(json!(with_hints)).await.body;
    assert_eq!(
        (&worse["hintsUsed"], &worse["xpEarned"]),
        (&json!(3), &json!(100))
    );
}

#[tokio::test]
async fn la_date_de_debut_est_retenue_puis_ne_change_plus() {
    let app = App::start().await;
    let player = app.player(ZOE).await;
    player.delete(RUN).await;
    let start = "2031-07-15T13:47:12.000Z";
    for date in [start, "2026-12-08T09:00:00Z"] {
        let sent = json!({ "actions": solution(1), "startedAt": date });
        assert_eq!(player.put(RUN, sent).await.body["startedAt"], start);
        assert_eq!(player.get(RUN).await.body["startedAt"], start);
    }
    for bad in [
        json!("hier"),
        json!(12),
        json!(null),
        json!("2026-13-45T00:00:00Z"),
    ] {
        let sent = json!({ "actions": solution(1), "startedAt": bad });
        let reply = player.put(RUN, sent).await;
        reply.assert_refused(400, "Le champ « startedAt » doit être une date ISO 8601.");
    }
}

#[tokio::test]
async fn une_mission_inconnue_ou_pas_encore_portee_repond_404() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    for path in [
        "/api/missions/inexistante/run",
        "/api/missions/boulangerie/run",
        "/api/missions/%ff/run",
    ] {
        let unreadable_body = player.put(path, "{oups").await;
        for reply in [
            player.get(path).await,
            unreadable_body,
            player.delete(path).await,
        ] {
            reply.assert_refused(404, "Mission introuvable.");
        }
    }
}

#[tokio::test]
async fn un_corps_mal_forme_est_refuse() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let invalid_json = player.put(RUN, "{pas du json").await;
    invalid_json.assert_refused(400, "Corps de requête invalide (JSON attendu).");
    for body in [json!({}), json!([]), json!(null), json!({ "actions": "x" })] {
        let reply = player.put(RUN, body).await;
        reply.assert_refused(400, "Le champ « actions » doit être une liste.");
    }
    for action in [
        json!({ "type": "cmd" }),
        json!({ "line": "ls" }),
        json!("ls"),
        cmd(&"a".repeat(501)),
        cmd(&"🔑".repeat(251)),
        json!({ "type": "futur", "data": "x".repeat(3_000) }),
        json!({ "type": "script", "lang": "ruby" }),
    ] {
        player
            .save(json!([action]))
            .await
            .assert_refused(400, INVALID_ACTIONS);
    }
    let many = vec![json!({ "type": "hint" }); 2_001];
    let many = player.save(json!(many)).await;
    many.assert_refused(413, "Trop d'actions (2000 au maximum).");
    // Aucun de ces envois n'a touché à la partie.
    assert_eq!(player.get(RUN).await.body["actions"], solution(3));
}

#[tokio::test]
async fn une_action_trop_imbriquee_est_refusee_comme_une_action_invalide() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let nested = |depth: usize| {
        let (open, close) = ("[".repeat(depth), "]".repeat(depth));
        format!(r#"{{"actions":[{{"type":"futur","x":{open}{close}}}]}}"#)
    };
    assert_eq!(player.put(RUN, nested(125)).await.status, 200);
    // La réponse ajoute deux niveaux : un de moins, pour que ce test puisse la relire.
    assert_eq!(player.put(RUN, nested(124)).await.status, 200);
    assert_eq!(player.get(RUN).await.body["readable"], true);
    let refused = player.put(RUN, nested(126)).await;
    refused.assert_refused(400, INVALID_ACTIONS);
}

#[tokio::test]
async fn les_actions_connues_mais_pas_portees_sont_gardees() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let actions = json!([
        cmd("cat mission.txt"),
        { "type": "script", "lang": "python", "file": "a.py",
          "calls": [{ "kind": "tcp", "host": "10.10.0.10", "port": 80 }],
          "stdout": "é\n", "stderr": "", "exitCode": 0 },
        { "type": "file-write", "path": "a.sh", "content": "echo" },
        { "type": "interrupt" },
        { "type": "fix-edit", "host": "web", "path": "/etc/x", "content": "" },
        { "type": "fix-check" },
        { "type": "fix-reveal" },
        { "type": "hint" },
    ]);
    assert_eq!(player.save(actions.clone()).await.body["done"], 1);
    assert_eq!(player.get(RUN).await.body["actions"], actions);
}

#[tokio::test]
async fn une_moitie_d_emoji_ou_une_cle_proto_ne_perd_rien() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let body =
        r#"{"actions":[{"type":"cmd","line":"cat \ud83d"},{"type":"futur","__proto__":{"a":1}}]}"#;
    assert_eq!(player.put(RUN, body).await.status, 200);
    let actions = player.get(RUN).await.body["actions"].take();
    let foreign: Value = serde_json::from_str(r#"{"type":"futur","__proto__":{"a":1}}"#).unwrap();
    assert_eq!(actions, json!([cmd("cat \u{FFFD}"), foreign]));

    // Même chose pour un journal déjà en base.
    app.execute(r#"UPDATE mission_runs SET actions = '[{"type":"cmd","line":"echo \udd11 ok"}]'"#)
        .await;
    let actions = player.get(RUN).await.body["actions"].take();
    assert_eq!(actions, json!([cmd("echo \u{FFFD} ok")]));
}

#[tokio::test]
async fn un_journal_illisible_est_signale_et_reste_en_base() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let deep = "UPDATE mission_runs SET schema_version = 1,
        actions = '[{\"type\":\"futur\",\"x\":' || replace(hex(zeroblob(130)), '00', '[')
          || replace(hex(zeroblob(130)), '00', ']') || '}]'";
    for change in [
        "UPDATE mission_runs SET actions = '{oups'",
        "UPDATE mission_runs SET actions = '[]', schema_version = 2",
        deep,
    ] {
        app.execute(change).await;
        let mut sql = app.sql().await;
        let mut stored = async || -> Vec<String> {
            let rows = sqlx::query_scalar("SELECT actions FROM mission_runs ORDER BY rowid");
            rows.fetch_all(&mut sql).await.unwrap()
        };
        let before = stored().await;
        let expected = json!({ "readable": false, "startedAt": "2026-12-08T13:32:00.000Z" });
        assert_eq!(player.get(RUN).await.body, expected);
        assert_eq!(stored().await, before);
    }
}

#[tokio::test]
async fn un_corps_trop_gros_ou_sans_type_json_est_refuse() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let too_big = player.put(RUN, "x".repeat(MAX_BODY_BYTES + 1)).await;
    too_big.assert_refused(413, TOO_BIG);
    let largest = player.put(RUN, "x".repeat(MAX_BODY_BYTES)).await;
    largest.assert_refused(400, "Corps de requête invalide (JSON attendu).");

    let put = || player.request(Method::PUT, RUN);
    let declared = put()
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CONTENT_LENGTH, "99999999")
        .body(Body::from(r#"{"actions":[]}"#));
    let declared = app.send(declared.unwrap()).await;
    declared.assert_refused(413, TOO_BIG);

    let bare = put().body(Body::from(r#"{"actions":[]}"#)).unwrap();
    app.send(bare).await.assert_refused(
        415,
        "Type de contenu non pris en charge (application/json attendu).",
    );
}

#[tokio::test]
async fn un_corps_envoye_morceau_par_morceau_n_est_pas_lu_au_dela_du_plafond() {
    use futures_util::stream;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let app = App::start().await;
    let player = app.player(ALICE).await;
    let send = async |body: Body| {
        let request = player
            .request(Method::PUT, RUN)
            .header(header::CONTENT_TYPE, "application/json");
        app.send(request.body(body).unwrap()).await
    };

    let sent = Arc::new(AtomicUsize::new(0));
    let counter = sent.clone();
    let endless = stream::repeat_with(move || {
        counter.fetch_add(1, Ordering::SeqCst);
        Ok::<_, std::io::Error>(vec![b'x'; 1_000_000])
    });
    let reply = send(Body::from_stream(endless)).await;
    reply.assert_refused(413, TOO_BIG);
    assert!(sent.load(Ordering::SeqCst) <= 18);

    let broken = stream::iter([Err::<Vec<u8>, _>(std::io::Error::other("coupé"))]);
    let reply = send(Body::from_stream(broken)).await;
    reply.assert_refused(400, "Requête interrompue ou illisible.");
}

#[tokio::test]
async fn un_gros_corps_de_petits_elements_est_refuse_comme_aujourd_hui() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let full_of = |element: &str| {
        let count = (MAX_BODY_BYTES - 100) / (element.len() + 1);
        vec![element; count].join(",")
    };
    for element in ["0", r#"{"a":0}"#] {
        let elements = full_of(element);
        let many = player
            .put(RUN, format!(r#"{{"actions":[{elements}]}}"#))
            .await;
        many.assert_refused(413, "Trop d'actions (2000 au maximum).");
        let one = format!(r#"{{"actions":[{{"type":"hint","x":[{elements}]}}]}}"#);
        player
            .put(RUN, one)
            .await
            .assert_refused(400, INVALID_ACTIONS);
    }
    // La date est vérifiée avant le nombre d'actions.
    let body = format!(r#"{{"actions":[{}],"startedAt":"hier"}}"#, full_of("0"));
    let reply = player.put(RUN, body).await;
    reply.assert_refused(400, "Le champ « startedAt » doit être une date ISO 8601.");
}
