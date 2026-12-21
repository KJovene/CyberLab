use std::sync::Arc;

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Method, Request, header};
use cyberlab_application::domain::PasswordHash;
use cyberlab_application::ports::{PasswordHasher, VerificationError};
use cyberlab_infrastructure::ScryptPasswords;
use serde_json::json;
use tokio::sync::Mutex;

use crate::app::{ALICE, App, COOKIE_NAME, ORIGIN, RUN, ZOE, get, post, solution};

const DAY_MS: i64 = 24 * 60 * 60 * 1_000;

#[tokio::test]
async fn un_compte_existant_se_connecte_avec_son_mot_de_passe() {
    let app = App::start().await;
    for (account, username) in [(ALICE, "Alice"), (ZOE, "Zoe")] {
        let reply = app.log_in(account).await;
        assert_eq!(reply.status, 200);
        let user = &reply.body["user"];
        assert_eq!(user["username"], username);
        assert_eq!(user["email"], account.0);
        assert_eq!(user["id"].as_str().unwrap().len(), 32);
        assert_eq!(reply.body.as_object().unwrap().len(), 1);
        assert_eq!(user.as_object().unwrap().len(), 3);

        let player = app.player(account).await;
        let session = player.get("/api/session").await;
        assert_eq!((session.status.as_u16(), session.body), (200, reply.body));
    }
    // L'adresse se compare en minuscules, le mot de passe après normalisation NFKC.
    let same = app.log_in(("ZOE@Example.TEST", "Pâte-à-crêpes-1")).await;
    assert_eq!(same.status, 200);
}

#[tokio::test]
async fn le_cookie_porte_un_jeton_dont_la_base_ne_garde_que_l_empreinte() {
    let app = App::start().await;
    let reply = app.log_in(ALICE).await;
    let cookie = reply.set_cookie().unwrap();
    let (name, rest) = cookie.split_once('=').unwrap();
    let (token, attributes) = rest.split_once("; ").unwrap();
    assert_eq!(name, COOKIE_NAME);
    assert_eq!(token.len(), 64);
    assert_eq!(attributes, "Path=/; Max-Age=604800; HttpOnly; SameSite=Lax");

    let mut sql = app.sql().await;
    let stored: Vec<String> = sqlx::query_scalar("SELECT token FROM session")
        .fetch_all(&mut sql)
        .await
        .unwrap();
    assert_eq!(stored.len(), 1);
    assert_ne!(stored[0], token);

    let secure = App::with("https://cyberlab.example", |_| {}).await;
    let reply = secure.log_in(ALICE).await;
    let cookie = reply.set_cookie().unwrap();
    assert!(cookie.starts_with("__Secure-cyberlab.session_token="));
    assert!(cookie.ends_with("; Secure"));
}

/// Vrai calcul scrypt, qui note les empreintes vérifiées.
#[derive(Default)]
struct WatchedPasswords {
    scrypt: ScryptPasswords,
    verified: Mutex<Vec<PasswordHash>>,
}

#[async_trait]
impl PasswordHasher for WatchedPasswords {
    async fn verify(&self, password: &str, hash: &PasswordHash) -> Result<bool, VerificationError> {
        self.verified.lock().await.push(hash.clone());
        self.scrypt.verify(password, hash).await
    }

    fn decoy(&self) -> PasswordHash {
        self.scrypt.decoy()
    }
}

#[tokio::test]
async fn un_compte_inconnu_et_un_mauvais_mot_de_passe_ont_la_meme_reponse() {
    let passwords = Arc::new(WatchedPasswords::default());
    let app = App::with(ORIGIN, |ports| ports.passwords = passwords.clone()).await;
    let wrong = app.log_in((ALICE.0, "Corpus-Etape1")).await;
    let unknown = app.log_in(("eve@example.test", ALICE.1)).await;
    for reply in [&wrong, &unknown] {
        reply.assert_refused(401, "E-mail ou mot de passe incorrect.");
        assert_eq!(reply.set_cookie(), None);
    }
    assert_eq!(wrong.headers, unknown.headers);
    // Un calcul complet dans les deux cas, sur une empreinte de même forme.
    let verified = passwords.verified.lock().await;
    assert_eq!(verified.len(), 2);
    assert_eq!(verified[1], passwords.decoy());
    assert_eq!(verified[0].as_str().len(), verified[1].as_str().len());
}

struct BusyPasswords;

#[async_trait]
impl PasswordHasher for BusyPasswords {
    async fn verify(&self, _: &str, _: &PasswordHash) -> Result<bool, VerificationError> {
        Err(VerificationError::Busy)
    }

    fn decoy(&self) -> PasswordHash {
        PasswordHash::new("")
    }
}

#[tokio::test]
async fn trop_de_connexions_en_attente_font_repondre_que_le_serveur_est_occupe() {
    let app = App::with(ORIGIN, |ports| ports.passwords = Arc::new(BusyPasswords)).await;
    let reply = app.log_in(ALICE).await;
    reply.assert_refused(503, "Le serveur est occupé, réessaie dans un instant.");
    assert_eq!(reply.headers[header::RETRY_AFTER], "2");
}

#[tokio::test]
async fn un_autre_cookie_ne_deconnecte_jamais_le_joueur() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let stale = format!("{COOKIE_NAME}=perime");
    let valid = &player.cookie;
    let with_bytes = [b"a=caf\xe9; ", valid.as_bytes()].concat();
    let fourth = format!("{stale}; {stale}; {stale}; {valid}");
    let fifth = format!("{stale}; {fourth}");
    for (cookies, status) in [
        (with_bytes, 200),
        (fourth.into_bytes(), 200),
        (fifth.into_bytes(), 401),
    ] {
        let request = Request::builder().uri("/api/session");
        let request = request.header(header::COOKIE, cookies).body(Body::empty());
        assert_eq!(app.send(request.unwrap()).await.status, status);
    }

    // C'est le bon jeton qui est prolongé, et tous sont fermés à la déconnexion.
    age_session(&app).await;
    let both = format!("{stale}; {valid}");
    let request = Request::builder().uri(RUN).header(header::COOKIE, &both);
    let reply = app.send(request.body(Body::empty()).unwrap()).await;
    assert!(reply.set_cookie().unwrap().starts_with(valid.as_str()));
    let request = post("/api/auth/deconnexion").header(header::COOKIE, &both);
    app.send(request.body(Body::empty()).unwrap()).await;
    assert_eq!(player.get("/api/session").await.status, 401);
}

#[tokio::test]
async fn une_connexion_mal_formee_est_refusee() {
    let app = App::start().await;
    let send = async |content_type: &str, body: String| {
        let request = post("/api/auth/connexion").header(header::CONTENT_TYPE, content_type);
        app.send(request.body(Body::from(body)).unwrap()).await
    };
    let json = "application/json; charset=utf-8";
    let invalid = "Corps de requête invalide (JSON attendu).";
    send(json, "{oups".to_owned())
        .await
        .assert_refused(400, invalid);
    send(json, "[".repeat(200))
        .await
        .assert_refused(400, invalid);
    for body in [
        "{}",
        "null",
        r#"{"email":"a@b.fr"}"#,
        r#"{"email":1,"password":"x"}"#,
    ] {
        let reply = send(json, body.to_owned()).await;
        reply.assert_refused(400, "Saisis ton e-mail et ton mot de passe.");
    }
    let form = send("application/x-www-form-urlencoded", "email=a".to_owned()).await;
    form.assert_refused(
        415,
        "Type de contenu non pris en charge (application/json attendu).",
    );
    let big = json!({ "email": "a@b.fr", "password": "x".repeat(16 * 1024) });
    let big = send(json, big.to_string()).await;
    big.assert_refused(413, "Requête trop volumineuse.");
}

#[tokio::test]
async fn la_deconnexion_ferme_la_session_et_efface_le_cookie() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    // Un jeton volé avant la déconnexion ne sert plus à rien après.
    for _ in 0..2 {
        let request = player.request(Method::POST, "/api/auth/deconnexion");
        let reply = app.send(request.body(Body::empty()).unwrap()).await;
        assert_eq!(reply.status, 204);
        let cleared = "cyberlab.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
        assert_eq!(reply.set_cookie(), Some(cleared));
    }
    let session = player.get("/api/session").await;
    session.assert_refused(401, "Connexion requise.");
    let without_cookie = post("/api/auth/deconnexion").body(Body::empty()).unwrap();
    assert_eq!(app.send(without_cookie).await.status, 204);
}

#[tokio::test]
async fn sans_session_valable_chaque_route_du_joueur_repond_401() {
    let app = App::start().await;
    let expired = app.player(ALICE).await;
    app.execute("UPDATE session SET expires_at = 1").await;
    // Jeton signé de Better Auth, tel que les navigateurs l'ont encore.
    let old = format!("{COOKIE_NAME}=zo5RIeQcMTHmrftyQADF5UijlV8GUZbf.c2lnbmF0dXJl%3D");
    for cookie in ["", "autre=1", &old, &expired.cookie] {
        for (method, path) in [
            (Method::GET, "/api/session"),
            (Method::GET, "/api/missions"),
            (Method::GET, RUN),
            (Method::PUT, RUN),
            (Method::DELETE, RUN),
            // La session est vérifiée avant la mission.
            (Method::GET, "/api/missions/inconnue/run"),
        ] {
            let request = Request::builder().method(method).uri(path);
            let request = request.header(header::COOKIE, cookie);
            let reply = app.send(request.body(Body::empty()).unwrap()).await;
            reply.assert_refused(401, "Connexion requise.");
        }
    }
    let without_cookie = app.send(get("/api/session")).await;
    without_cookie.assert_refused(401, "Connexion requise.");
}

/// Fin de la seule session ouverte.
async fn session_end(app: &App) -> i64 {
    let mut sql = app.sql().await;
    let end = sqlx::query_scalar("SELECT expires_at FROM session");
    end.fetch_one(&mut sql).await.unwrap()
}

/// Remet la fin de la session comme si sa dernière prolongation datait de deux jours.
async fn age_session(app: &App) -> i64 {
    app.execute("UPDATE session SET expires_at = created_at + 5 * 86400000")
        .await;
    session_end(app).await
}

#[tokio::test]
async fn seules_les_routes_de_la_partie_prolongent_la_session() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let aged = age_session(&app).await;
    for path in ["/api/session", "/api/missions"] {
        let reply = player.get(path).await;
        assert_eq!((reply.status.as_u16(), reply.set_cookie()), (200, None));
        assert_eq!(session_end(&app).await, aged, "{path}");
    }

    let renewed = Some(format!(
        "{}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax",
        player.cookie
    ));
    // Même un refus prolonge : la session, elle, était bonne.
    let requests = [
        (player.get(RUN).await, 200),
        (player.get("/api/missions/inconnue/run").await, 404),
        (player.save(solution(1)).await, 200),
        (player.save(json!("x")).await, 400),
        (player.delete(RUN).await, 204),
    ];
    assert_eq!(requests[0].0.set_cookie(), renewed.as_deref());
    // Prolongée une fois, elle ne l'est plus avant le lendemain.
    for (reply, status) in &requests[1..] {
        assert_eq!((reply.status.as_u16(), reply.set_cookie()), (*status, None));
    }
    assert!(session_end(&app).await > aged + DAY_MS);

    for (path, status) in [("/api/missions/inconnue/run", 404), (RUN, 200)] {
        age_session(&app).await;
        let reply = player.get(path).await;
        assert_eq!(reply.status, status);
        assert_eq!(reply.set_cookie(), renewed.as_deref());
    }
    age_session(&app).await;
    assert_eq!(
        player.save(solution(1)).await.set_cookie(),
        renewed.as_deref()
    );
    age_session(&app).await;
    assert_eq!(player.delete(RUN).await.set_cookie(), renewed.as_deref());
}
