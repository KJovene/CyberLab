use axum::body::Body;
use axum::http::{Method, Request, header};

use crate::app::{ALICE, App, ORIGIN, RUN, get, post};

const FOREIGN: &str = "Requête refusée : elle vient d'un autre site.";

#[tokio::test]
async fn une_modification_venue_d_un_autre_site_est_refusee() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let send = async |method: Method, path: &str, origin: &str| {
        let request = player.request(method, path).header(header::ORIGIN, origin);
        app.send(request.body(Body::empty()).unwrap()).await
    };
    for origin in [
        "https://pirate.example",
        "http://localhost:3001",
        "https://localhost:3000",
        "http://localhost:3000.pirate.example",
        "null",
        "",
    ] {
        for (method, path) in [
            (Method::POST, "/api/auth/connexion"),
            (Method::POST, "/api/auth/deconnexion"),
            (Method::PUT, RUN),
            (Method::DELETE, RUN),
        ] {
            send(method, path, origin)
                .await
                .assert_refused(403, FOREIGN);
        }
        // Une lecture ne change rien : le navigateur protège déjà sa réponse.
        assert_eq!(send(Method::GET, RUN, origin).await.status, 200);
    }
    // Rien n'a été effacé.
    assert_eq!(player.get(RUN).await.body["readable"], true);

    assert_eq!(send(Method::DELETE, RUN, ORIGIN).await.status, 204);
    assert_eq!(player.delete(RUN).await.status, 204);
    let doubled = player
        .request(Method::DELETE, RUN)
        .header(header::ORIGIN, ORIGIN)
        .header(header::ORIGIN, "https://pirate.example");
    let doubled = app.send(doubled.body(Body::empty()).unwrap()).await;
    doubled.assert_refused(403, FOREIGN);
}

#[tokio::test]
async fn toutes_les_reponses_portent_les_en_tetes_de_securite() {
    let headers = [
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "same-origin"),
        ("x-frame-options", "DENY"),
        ("content-security-policy", "frame-ancestors 'none'"),
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-embedder-policy", "require-corp"),
        ("cache-control", "no-store"),
    ];
    for (public_url, hsts) in [
        (ORIGIN, None),
        ("https://cyberlab.example", Some("max-age=31536000")),
    ] {
        let app = App::with(public_url, |_| {}).await;
        let foreign = post("/api/auth/connexion").header(header::ORIGIN, "https://pirate.example");
        for (request, status) in [
            (get("/api/health"), 200),
            (get("/api/session"), 401),
            (get("/nulle-part"), 404),
            (foreign.body(Body::empty()).unwrap(), 403),
        ] {
            let reply = app.send(request).await;
            assert_eq!(reply.status, status);
            for (name, value) in headers {
                assert_eq!(reply.headers[name], value, "{name}");
            }
            let sent = reply.headers.get("strict-transport-security");
            assert_eq!(sent.map(|value| value.to_str().unwrap()), hsts);
        }
    }
}

#[tokio::test]
async fn la_sante_se_lit_sans_session() {
    let app = App::start().await;
    let reply = app.send(get("/api/health")).await;
    assert_eq!(reply.body, serde_json::json!({ "ok": true }));
}

#[tokio::test]
async fn une_adresse_ou_une_methode_inconnue_a_une_reponse_en_json() {
    let app = App::start().await;
    let player = app.player(ALICE).await;
    let unknown = player.get("/api/inconnue").await;
    unknown.assert_refused(404, "Adresse introuvable.");
    for path in ["/api/health", "/api/missions", RUN] {
        let request = Request::builder().method(Method::PATCH).uri(path);
        let reply = app.send(request.body(Body::empty()).unwrap()).await;
        reply.assert_refused(405, "Méthode non autorisée.");
    }
}
