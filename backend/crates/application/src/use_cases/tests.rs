use std::sync::Arc;
use std::time::Duration;

use cyberlab_engine::game::CapturedRun;
use cyberlab_missions::registry;
use serde_json::json;

use super::*;
use crate::domain::journal::RunJournal;
use crate::domain::{RunKey, RunScore, SessionToken, Timestamp, UserId};
use crate::ports::{ReplayFailure, ReplayInput, ReplayOutcome, RunRepository, SessionRepository};
use crate::testing::contracts::{self, alice, bob};
use crate::testing::{CountingTokens, InMemoryStore, ManualClock, PlainPasswords, ScriptedReplays};

const NOW: Timestamp = Timestamp::from_ms(1_796_736_720_000);
const HOUR: Duration = Duration::from_secs(3_600);

fn store() -> Arc<InMemoryStore> {
    Arc::new(InMemoryStore::with_accounts([alice(), bob()]))
}

#[tokio::test]
async fn la_version_en_memoire_respecte_les_contrats() {
    contracts::users(&*store()).await;
    contracts::sessions(&*store()).await;
    let runs = store();
    contracts::runs(&*runs, &*runs).await;
}

mod sessions {
    use super::*;

    struct Fixture {
        store: Arc<InMemoryStore>,
        passwords: Arc<PlainPasswords>,
        clock: Arc<ManualClock>,
        login: Login,
        current: CurrentSession,
    }

    fn fixture() -> Fixture {
        let store = store();
        let passwords = Arc::new(PlainPasswords::default());
        let clock = Arc::new(ManualClock::at(NOW));
        Fixture {
            login: Login::new(
                store.clone(),
                store.clone(),
                passwords.clone(),
                Arc::new(CountingTokens::default()),
                clock.clone(),
            ),
            current: CurrentSession::new(store.clone(), store.clone(), clock.clone()),
            store,
            passwords,
            clock,
        }
    }

    impl Fixture {
        async fn log_in(&self) -> SessionToken {
            let opened = self
                .login
                .execute("alice@example.test", "mot de passe de alice");
            opened.await.unwrap().token
        }

        async fn end_of(&self, token: &SessionToken) -> Option<Timestamp> {
            let session = SessionRepository::find(&*self.store, &token.digest()).await;
            session.unwrap().map(|session| session.expires_at)
        }
    }

    #[tokio::test]
    async fn un_bon_mot_de_passe_ouvre_une_session_de_sept_jours() {
        let app = fixture();
        let opened = app
            .login
            .execute("ALICE@Example.test", "mot de passe de alice")
            .await
            .unwrap();
        assert_eq!(opened.user, alice().user);
        assert_eq!(
            app.end_of(&opened.token).await,
            Some(NOW.plus(24 * 7 * HOUR))
        );
        let session = app.current.execute(&opened.token, Renewal::Never).await;
        assert_eq!(session.unwrap().unwrap().user, alice().user);
    }

    #[tokio::test]
    async fn un_compte_inconnu_coute_la_meme_verification_qu_un_mauvais_mot_de_passe() {
        let app = fixture();
        for email in ["alice@example.test", "eve@example.test"] {
            // « leurre » est le mot de passe de l'empreinte sans compte : il n'ouvre rien non plus.
            let refused = app.login.execute(email, "leurre").await;
            assert!(matches!(refused, Err(LoginError::WrongCredentials)));
        }
        let verified = app.passwords.verified();
        assert_eq!(verified.len(), 2);
        assert_eq!(verified[0], alice().password_hash);
        assert_eq!(verified[1].as_str(), "leurre");
    }

    #[tokio::test]
    async fn seule_une_requete_autorisee_prolonge_la_session_et_une_fois_par_jour() {
        let app = fixture();
        let token = app.log_in().await;
        let first_end = app.end_of(&token).await;
        let renewed_by = async |renewal| {
            let session = app.current.execute(&token, renewal).await;
            session.unwrap().unwrap().is_renewed
        };

        app.clock.set(NOW.plus(23 * HOUR));
        assert!(!renewed_by(Renewal::Allowed).await);
        app.clock.set(NOW.plus(24 * HOUR));
        assert!(!renewed_by(Renewal::Never).await);
        assert_eq!(app.end_of(&token).await, first_end);

        assert!(renewed_by(Renewal::Allowed).await);
        assert_eq!(app.end_of(&token).await, Some(NOW.plus(24 * 8 * HOUR)));
        assert!(!renewed_by(Renewal::Allowed).await);
    }

    #[tokio::test]
    async fn une_session_expiree_est_refusee_et_effacee() {
        let app = fixture();
        let token = app.log_in().await;
        app.clock
            .set(NOW.plus(24 * 7 * HOUR + Duration::from_millis(1)));
        let session = app.current.execute(&token, Renewal::Allowed).await;
        assert_eq!(session.unwrap(), None);
        assert_eq!(app.end_of(&token).await, None);
    }

    #[tokio::test]
    async fn une_connexion_efface_les_sessions_expirees_du_joueur() {
        let app = fixture();
        let old = app.log_in().await;
        app.clock.set(NOW.plus(24 * 8 * HOUR));
        let recent = app.log_in().await;
        assert_eq!(app.end_of(&old).await, None);
        assert!(app.end_of(&recent).await.is_some());
    }

    #[tokio::test]
    async fn la_deconnexion_ferme_la_session_et_se_repete_sans_erreur() {
        let app = fixture();
        let (token, other) = (app.log_in().await, app.log_in().await);
        let logout = Logout::new(app.store.clone());
        for _ in 0..2 {
            logout.execute(&token).await.unwrap();
        }
        let is_open = async |token| {
            let session = app.current.execute(token, Renewal::Never).await;
            session.unwrap().is_some()
        };
        assert!(!is_open(&token).await);
        assert!(is_open(&other).await);
        assert!(!is_open(&SessionToken::new("inconnu")).await);
    }
}

mod runs {
    use super::*;

    fn key(user: &str, mission: &str) -> RunKey {
        RunKey {
            user_id: UserId::new(user),
            mission_id: mission.to_owned(),
        }
    }

    fn initiation() -> RunKey {
        key("alice", "initiation")
    }

    fn journal(actions: serde_json::Value) -> RunJournal {
        RunJournal::read(&actions.to_string()).unwrap()
    }

    fn outcome(captured_with: Option<u32>) -> ReplayOutcome {
        ReplayOutcome {
            score: RunScore {
                done: if captured_with.is_some() { 5 } else { 1 },
                total: 5,
                captured: captured_with.is_some(),
                hints_used: captured_with.unwrap_or(0),
            },
            captured_run: captured_with
                .map(|hints| CapturedRun::new(hints, vec!["commentaire-html".to_owned()], None)),
        }
    }

    fn save_run(
        store: &Arc<InMemoryStore>,
        replay: impl Fn(ReplayInput) -> Result<ReplayOutcome, ReplayFailure> + Send + Sync + 'static,
    ) -> SaveRun {
        SaveRun::new(
            registry(),
            store.clone(),
            Arc::new(ScriptedReplays::new(replay)),
            Arc::new(ManualClock::at(NOW)),
        )
    }

    async fn save(use_case: &SaveRun, start: Option<Timestamp>) -> Result<SavedRun, SaveRunError> {
        let pending = use_case.begin(initiation())?;
        let actions = journal(json!([{ "type": "hint" }]));
        use_case.execute(pending, actions, start).await
    }

    #[tokio::test]
    async fn le_resultat_enregistre_est_celui_du_rejeu() {
        let store = store();
        let use_case = save_run(&store, |_| Ok(outcome(Some(1))));
        let saved = save(&use_case, None).await.unwrap();
        assert_eq!(saved.score, outcome(Some(1)).score);
        assert_eq!((saved.xp_earned, saved.started_at), (90, NOW));

        // Partie moins bonne, puis pas finie : la progression ne diminue jamais.
        for captured in [Some(4), None] {
            let use_case = save_run(&store, move |_| Ok(outcome(captured)));
            assert_eq!(save(&use_case, None).await.unwrap().xp_earned, 90);
        }
    }

    #[tokio::test]
    async fn une_action_etrangere_traverse_la_sauvegarde_sans_changer() {
        let store = store();
        let actions = json!([
            { "type": "cmd", "line": "ls" },
            { "type": "note-future", "details": { "ligne": 3, "etiquettes": ["é", null] } },
            { "type": "hint" },
        ]);
        let use_case = save_run(&store, |_| Ok(outcome(None)));
        let pending = use_case.begin(initiation()).unwrap();
        let saved = use_case.execute(pending, journal(actions.clone()), None);
        saved.await.unwrap();

        let load = LoadRun::new(registry(), store);
        let run = load.execute(&initiation()).await.unwrap().unwrap();
        assert_eq!(json!(run.actions), actions);
    }

    #[tokio::test]
    async fn une_partie_recommencee_pendant_le_rejeu_n_est_pas_enregistree() {
        let store = store();
        let first = save_run(&store, |_| Ok(outcome(None)));
        save(&first, None).await.unwrap();

        let during_replay = store.clone();
        let interrupted = save_run(&store, move |_| {
            let restart = ResetRun::new(registry(), during_replay.clone());
            now_or_panic(restart.execute(&initiation())).unwrap();
            Ok(outcome(Some(0)))
        });
        let refused = save(&interrupted, None).await;
        assert!(matches!(refused, Err(SaveRunError::Restarted)));
        assert_eq!(
            RunRepository::find(&*store, &initiation()).await.unwrap(),
            None
        );
        let missions = ListMissions::new(registry(), store);
        let dashboard = missions.execute(&UserId::new("alice")).await.unwrap();
        assert_eq!(dashboard.total_xp, 0);
    }

    /// Résultat d'un calcul qui n'attend rien, comme ceux de la base en mémoire.
    fn now_or_panic<T>(future: impl Future<Output = T>) -> T {
        let mut context = std::task::Context::from_waker(std::task::Waker::noop());
        match std::pin::pin!(future).poll(&mut context) {
            std::task::Poll::Ready(value) => value,
            std::task::Poll::Pending => panic!("calcul en attente"),
        }
    }

    #[tokio::test]
    async fn un_rejeu_refuse_n_enregistre_rien() {
        let store = store();
        let costly = save(&save_run(&store, |_| Err(ReplayFailure::TooCostly)), None).await;
        assert!(matches!(costly, Err(SaveRunError::TooCostly)));
        let busy = save(&save_run(&store, |_| Err(ReplayFailure::Busy)), None).await;
        assert!(matches!(busy, Err(SaveRunError::Busy)));
        assert_eq!(
            RunRepository::find(&*store, &initiation()).await.unwrap(),
            None
        );
    }

    #[tokio::test]
    async fn la_date_du_navigateur_est_retenue_a_la_premiere_sauvegarde_seulement() {
        let date = |iso| Timestamp::parse_iso(iso).unwrap();
        for (requested, kept) in [
            (None, NOW),
            (
                Some(date("2031-07-15T13:47:12Z")),
                date("2031-07-15T13:47:12Z"),
            ),
            (
                Some(date("2000-01-01T00:00:00Z")),
                date("2000-01-01T00:00:00Z"),
            ),
            (Some(date("1999-12-31T23:59:59.999Z")), NOW),
            (
                Some(date("2099-12-31T23:59:59.999Z")),
                date("2099-12-31T23:59:59.999Z"),
            ),
            (Some(date("2100-01-01T00:00:00Z")), NOW),
        ] {
            let use_case = save_run(&store(), move |input| {
                assert_eq!(input.started_at, kept);
                Ok(outcome(None))
            });
            for start in [requested, Some(date("2026-12-08T09:00:00Z")), None] {
                let saved = save(&use_case, start).await.unwrap();
                assert_eq!(saved.started_at, kept, "{requested:?}");
            }
        }
    }

    #[tokio::test]
    async fn un_joueur_ne_fait_qu_une_sauvegarde_a_la_fois() {
        let use_case = save_run(&store(), |_| Ok(outcome(None)));
        let pending = use_case.begin(initiation()).unwrap();
        let refused = use_case.begin(initiation());
        assert!(matches!(refused, Err(SaveRunError::AlreadySaving)));
        assert!(use_case.begin(key("bob", "initiation")).is_ok());
        drop(pending);
        save(&use_case, None).await.unwrap();
        assert!(use_case.begin(initiation()).is_ok());
    }

    #[tokio::test]
    async fn une_mission_absente_du_registre_est_inconnue() {
        let store = store();
        // Elle existe dans le jeu actuel, mais n'est pas encore portée.
        let bakery = key("alice", "boulangerie");
        let load = LoadRun::new(registry(), store.clone())
            .execute(&bakery)
            .await;
        assert!(matches!(load, Err(RunError::UnknownMission)));
        let reset = ResetRun::new(registry(), store.clone())
            .execute(&bakery)
            .await;
        assert!(matches!(reset, Err(RunError::UnknownMission)));
        let save = save_run(&store, |_| Ok(outcome(None))).begin(bakery);
        assert!(matches!(save, Err(SaveRunError::UnknownMission)));
    }

    #[tokio::test]
    async fn le_catalogue_montre_l_avancement_du_joueur() {
        let store = store();
        let missions = ListMissions::new(registry(), store.clone());
        let alice = UserId::new("alice");
        let first_of = async || {
            let dashboard = missions.execute(&alice).await.unwrap();
            (dashboard.missions[0].clone(), dashboard)
        };

        let (mission, dashboard) = first_of().await;
        assert_eq!((mission.id, mission.order), ("initiation", 0));
        assert_eq!(mission.state, MissionState::New);
        assert_eq!((mission.run, mission.completed_at), (None, None));
        assert_eq!((mission.xp, mission.max_xp), (0, 100));
        assert_eq!((mission.paths_found, mission.paths_total), (0, 1));
        assert_eq!((dashboard.total_xp, dashboard.max_xp), (0, 100));
        assert_eq!(dashboard.rank.current.id, "recrue");

        save(&save_run(&store, |_| Ok(outcome(None))), None)
            .await
            .unwrap();
        let (mission, _) = first_of().await;
        assert_eq!(mission.state, MissionState::InProgress);
        assert_eq!(mission.run, Some((outcome(None).score, NOW)));

        save(&save_run(&store, |_| Ok(outcome(Some(1)))), None)
            .await
            .unwrap();
        let reset = ResetRun::new(registry(), store.clone());
        reset.execute(&initiation()).await.unwrap();
        let (mission, dashboard) = first_of().await;
        assert_eq!(mission.state, MissionState::Completed);
        assert_eq!((mission.run, mission.completed_at), (None, Some(NOW)));
        assert_eq!((mission.xp, mission.paths_found), (90, 1));
        assert!(!mission.is_fixed);
        assert_eq!(dashboard.total_xp, 90);

        let other = missions.execute(&UserId::new("bob")).await.unwrap();
        assert_eq!(other.total_xp, 0);
    }
}
