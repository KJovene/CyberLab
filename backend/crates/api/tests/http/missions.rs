use serde_json::json;

use crate::app::{ALICE, App, RUN, ZOE, solution};

#[tokio::test]
async fn le_catalogue_montre_les_fiches_et_l_avancement() {
    let app = App::start().await;
    let reply = app.player(ALICE).await.get("/api/missions").await;
    assert_eq!(reply.status, 200);
    let mut body = reply.body;
    let mission = body["missions"][0].take();
    assert_eq!(
        body,
        json!({
            "totalXp": 90,
            "maxXp": 100,
            "rank": {
                "current": { "id": "recrue", "label": "Recrue", "minXp": 0 },
                "next": { "id": "apprenti", "label": "Apprenti", "minXp": 150 },
                "progress": 0.6,
            },
            "missions": [null],
        })
    );

    assert_eq!(mission["id"], "initiation");
    assert_eq!(mission["order"], 0);
    assert_eq!(mission["title"], "Premier contact");
    assert_eq!(mission["thematique"]["id"], "decouverte");
    assert_eq!(mission["niveau"], json!({ "id": 1, "label": "Débutant" }));
    assert_eq!(mission["format"]["id"], "scenario");
    assert_eq!(mission["etiquettes"][5]["id"], "nmap");
    assert!(mission["summary"].is_string());
    assert!(!mission["briefing"].as_str().unwrap().is_empty());
    assert_eq!(mission["scope"], json!(["10.10.0.10"]));
    // Réussie une première fois, puis recommencée : 3 objectifs sur 5.
    assert_eq!(mission["state"], "terminee");
    let run = json!({ "done": 3, "total": 5, "captured": false });
    assert_eq!(mission["run"], run);
    assert_eq!(mission["updatedAt"], 1_796_737_200_000_i64);
    assert_eq!(mission["completedAt"], "2026-12-01T18:20:00.000Z");
    assert_eq!(
        (&mission["xp"], &mission["maxXp"]),
        (&json!(90), &json!(100))
    );
    assert_eq!(mission["paths"], json!({ "found": 1, "total": 1 }));
    assert_eq!(mission["fix"], json!(null));
    assert_eq!(mission.as_object().unwrap().len(), 18);
}

#[tokio::test]
async fn chaque_joueur_voit_son_propre_avancement() {
    let app = App::start().await;
    let zoe = app.player(ZOE).await;
    let mission = async || zoe.get("/api/missions").await.body["missions"][0].take();
    assert_eq!(mission().await["state"], "en-cours");
    assert_eq!(mission().await["completedAt"], json!(null));

    zoe.delete(RUN).await;
    let fresh = mission().await;
    assert_eq!(fresh["state"], "nouvelle");
    assert_eq!(
        (&fresh["run"], &fresh["updatedAt"]),
        (&json!(null), &json!(null))
    );

    zoe.save(solution(5)).await;
    let done = mission().await;
    assert_eq!(
        (&done["state"], &done["xp"]),
        (&json!("terminee"), &json!(100))
    );
}

#[tokio::test]
async fn une_correction_deja_validee_reste_acquise() {
    let app = App::start().await;
    app.execute("UPDATE mission_progress SET fix_validated = 1")
        .await;
    let alice = app.player(ALICE).await;
    let mission = alice.get("/api/missions").await.body["missions"][0].take();
    assert_eq!(
        (&mission["fix"], &mission["xp"]),
        (&json!("validee"), &json!(140))
    );

    alice.save(solution(5)).await;
    let mut sql = app.sql().await;
    let kept = "SELECT best_base_xp, fix_validated, first_completed_at FROM mission_progress";
    let kept: (i64, bool, i64) = sqlx::query_as(kept).fetch_one(&mut sql).await.unwrap();
    assert_eq!(kept, (100, true, 1_796_149_200_000));
}
