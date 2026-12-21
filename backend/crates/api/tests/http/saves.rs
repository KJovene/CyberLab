//! Ce qui peut arriver pendant le rejeu d'une sauvegarde.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Method, header};
use cyberlab_application::ports::{
    ReplayFailure, ReplayInput, ReplayOutcome, ReplayRunner, TechnicalError,
};
use cyberlab_application::testing::ScriptedReplays;
use cyberlab_infrastructure::ThreadReplays;
use cyberlab_missions::registry;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

use crate::app::{ALICE, App, RUN, ZOE, solution};

/// Vrai rejeu, qui attend que le test le laisse commencer.
#[derive(Clone)]
pub struct HeldReplays {
    started: Arc<Semaphore>,
    allowed: Arc<Semaphore>,
}

impl HeldReplays {
    pub fn new() -> Self {
        Self {
            started: Arc::new(Semaphore::new(0)),
            allowed: Arc::new(Semaphore::new(0)),
        }
    }

    pub async fn wait_for_start(&self) {
        self.started.acquire().await.unwrap().forget();
    }

    pub fn release(&self) {
        self.allowed.add_permits(1);
    }
}

#[async_trait]
impl ReplayRunner for HeldReplays {
    async fn replay(&self, input: ReplayInput) -> Result<ReplayOutcome, ReplayFailure> {
        self.started.add_permits(1);
        self.allowed.acquire().await.unwrap().forget();
        ThreadReplays::new(registry()).replay(input).await
    }
}

#[tokio::test]
async fn une_seule_sauvegarde_a_la_fois_par_joueur() {
    let replays = HeldReplays::new();
    let app = App::with_replays(replays.clone()).await;
    let (alice, zoe) = (app.player(ALICE).await, app.player(ZOE).await);
    let second_tab = async {
        replays.wait_for_start().await;
        let refused = alice.save(solution(5)).await;
        refused.assert_refused(429, "Une sauvegarde est déjà en cours.");
        // Un autre joueur n'attend pas.
        replays.release();
        replays.release();
        assert_eq!(zoe.save(solution(1)).await.status, 200);
    };
    let (first, ()) = tokio::join!(alice.save(solution(5)), second_tab);
    assert_eq!(first.status, 200);
    replays.release();
    assert_eq!(alice.save(solution(5)).await.status, 200);
}

#[tokio::test]
async fn une_partie_recommencee_pendant_le_rejeu_n_est_pas_ressuscitee() {
    let replays = HeldReplays::new();
    let app = App::with_replays(replays.clone()).await;
    let zoe = app.player(ZOE).await;
    let restart = async {
        replays.wait_for_start().await;
        assert_eq!(zoe.delete(RUN).await.status, 204);
        replays.release();
    };
    let (refused, ()) = tokio::join!(zoe.save(solution(5)), restart);
    assert_eq!(refused.status, 409);
    let expected = json!({
        "error": "Cette partie a été recommencée entre-temps.",
        "code": "restarted",
    });
    assert_eq!(refused.body, expected);
    assert_eq!(zoe.get(RUN).await.body, Value::Null);
    let missions = zoe.get("/api/missions").await.body;
    assert_eq!(missions["totalXp"], 0);
}

#[tokio::test]
async fn une_requete_abandonnee_pendant_le_rejeu_garde_sa_place_et_s_enregistre() {
    let replays = HeldReplays::new();
    let app = App::with_replays(replays.clone()).await;
    let alice = app.player(ALICE).await;
    let abandoned = tokio::select! {
        _ = alice.save(solution(5)) => false,
        () = replays.wait_for_start() => true,
    };
    assert!(abandoned);
    assert_eq!(alice.save(solution(1)).await.status, 429);

    replays.release();
    let recorded = async {
        while alice.get(RUN).await.body["actions"] != solution(5) {
            tokio::task::yield_now().await;
        }
    };
    let recorded = tokio::time::timeout(Duration::from_secs(10), recorded).await;
    assert!(recorded.is_ok(), "la partie n'a jamais été enregistrée");
}

#[tokio::test]
async fn un_rejeu_refuse_laisse_la_partie_intacte() {
    type Failure = fn() -> ReplayFailure;
    let broken: Failure = || TechnicalError::new("essai", "détail secret").into();
    for (failure, status, message) in [
        (
            (|| ReplayFailure::TooCostly) as Failure,
            422,
            "Cette partie est trop lourde à vérifier.",
        ),
        // Le moteur s'est arrêté : recommencer échouerait de même.
        (
            || ReplayFailure::Crashed,
            422,
            "Cette partie est trop lourde à vérifier.",
        ),
        (
            || ReplayFailure::Busy,
            503,
            "Le serveur est occupé, réessaie dans un instant.",
        ),
        (broken, 500, "Erreur interne, réessaie dans un instant."),
    ] {
        let app = App::with_replays(ScriptedReplays::new(move |_| Err(failure()))).await;
        let alice = app.player(ALICE).await;
        let reply = alice.save(solution(5)).await;
        reply.assert_refused(status, message);
        let retry_after = reply.headers.get(header::RETRY_AFTER);
        let expected = (status == 503).then_some("2");
        assert_eq!(retry_after.map(|value| value.to_str().unwrap()), expected);
        assert_eq!(alice.get(RUN).await.body["actions"], solution(3));
        // La place est rendue : un nouvel essai est possible.
        assert_eq!(alice.save(solution(5)).await.status, status);
    }
}

#[tokio::test]
async fn le_plus_gros_journal_valable_arrive_jusqu_au_rejeu() {
    let app = App::with_replays(ScriptedReplays::new(|input| {
        assert_eq!(input.actions.len(), 2_000);
        Err(ReplayFailure::TooCostly)
    }))
    .await;
    let alice = app.player(ALICE).await;
    for line in ["é".repeat(500), "🔑".repeat(250), "\u{1}".repeat(500)] {
        let actions = vec![json!({ "type": "cmd", "line": line }); 2_000];
        assert_eq!(alice.save(json!(actions)).await.status, 422);
    }
    // Un corps refusé avant le rejeu rend la place aussi.
    let request = alice.request(Method::PUT, RUN).body(Body::empty());
    assert_eq!(app.send(request.unwrap()).await.status, 415);
    assert_eq!(alice.save(json!([1])).await.status, 400);
}

#[tokio::test]
async fn deux_mille_balayages_se_rejouent_dans_le_temps_accorde() {
    let app = App::start().await;
    let alice = app.player(ALICE).await;
    let scan = json!({ "type": "cmd", "line": "nmap -p- 10.10.0.0/24" });
    let reply = alice.save(json!(vec![scan; 2_000])).await;
    assert_eq!(reply.status, 200);
}
