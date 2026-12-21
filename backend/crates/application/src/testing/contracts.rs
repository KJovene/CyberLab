//! Ce que chaque dépôt doit garantir, quelle que soit la base derrière lui.
//!
//! Chaque contrat attend un dépôt sans partie, sans session et sans progression, où existent les comptes
//! [`alice`] et [`bob`].

use std::time::Duration;

use cyberlab_engine::game::{CapturedRun, FixProgress, MissionProgress, SavedAction, ScoringRules};
use serde_json::{Value, json};

use crate::domain::{
    Credentials, PasswordHash, RunCommit, RunKey, RunScore, SESSION_LIFETIME, Session,
    SessionToken, StoredRun, Timestamp, User, UserId,
};
use crate::ports::{
    CommitError, ProgressRepository, RunRepository, SessionRepository, UserRepository,
};

const NOW: Timestamp = Timestamp::from_ms(1_796_736_720_000);
const LATER: Timestamp = Timestamp::from_ms(1_796_736_780_123);
const MISSION: &str = "initiation";

pub fn alice() -> Credentials {
    account("alice", "Alice")
}

pub fn bob() -> Credentials {
    account("bob", "Bob")
}

fn account(id: &str, username: &str) -> Credentials {
    Credentials {
        user: User {
            id: UserId::new(id),
            username: username.to_owned(),
            email: format!("{id}@example.test"),
        },
        password_hash: PasswordHash::new(format!("mot de passe de {id}")),
    }
}

pub async fn users(users: &dyn UserRepository) {
    let alice = alice();
    let found = users.credentials("alice@example.test").await.unwrap();
    assert_eq!(found, Some(alice.clone()));
    assert_eq!(users.find(&alice.user.id).await.unwrap(), Some(alice.user));
    assert_eq!(users.credentials("eve@example.test").await.unwrap(), None);
    assert_eq!(users.find(&UserId::new("eve")).await.unwrap(), None);
}

pub async fn sessions(sessions: &dyn SessionRepository) {
    let digest = SessionToken::new("jeton d'Alice").digest();
    let other = SessionToken::new("jeton de Bob").digest();
    let session = Session::opened(alice().user.id, NOW);
    assert_eq!(sessions.find(&digest).await.unwrap(), None);

    sessions.create(&digest, &session, NOW).await.unwrap();
    let bob_session = Session::opened(bob().user.id, NOW);
    sessions.create(&other, &bob_session, NOW).await.unwrap();
    assert_eq!(sessions.find(&digest).await.unwrap(), Some(session));

    let extended = Session::opened(alice().user.id, LATER);
    assert!(sessions.extend(&digest, &extended, LATER).await.unwrap());
    assert_eq!(
        sessions.find(&digest).await.unwrap(),
        Some(extended.clone())
    );
    assert_eq!(
        sessions.find(&other).await.unwrap(),
        Some(bob_session.clone())
    );

    sessions.delete(&digest).await.unwrap();
    sessions.delete(&digest).await.unwrap();
    assert_eq!(sessions.find(&digest).await.unwrap(), None);
    // Une session fermée ne rouvre pas.
    assert!(!sessions.extend(&digest, &extended, LATER).await.unwrap());
    assert_eq!(sessions.find(&digest).await.unwrap(), None);
    assert_eq!(sessions.find(&other).await.unwrap(), Some(bob_session));

    // Seules les sessions expirées de ce joueur sont effacées ; la dernière milliseconde est encore valable.
    let expires_at = LATER.plus(SESSION_LIFETIME);
    let just_after = expires_at.plus(Duration::from_millis(1));
    let recent = SessionToken::new("autre jeton d'Alice").digest();
    let recent_session = Session::opened(alice().user.id, just_after);
    sessions.create(&digest, &extended, LATER).await.unwrap();
    sessions
        .create(&recent, &recent_session, just_after)
        .await
        .unwrap();
    let is_open = async |digest| sessions.find(digest).await.unwrap().is_some();
    for (now, is_first_open) in [(expires_at, true), (just_after, false)] {
        sessions
            .delete_expired(&alice().user.id, now)
            .await
            .unwrap();
        assert_eq!(is_open(&digest).await, is_first_open);
        assert!(is_open(&recent).await && is_open(&other).await);
    }
}

pub async fn runs(runs: &dyn RunRepository, progress: &dyn ProgressRepository) {
    a_run_is_saved_read_back_and_deleted(runs, progress).await;
    a_restarted_run_is_never_overwritten(runs, progress).await;
    progress_never_decreases(runs, progress).await;
}

async fn a_run_is_saved_read_back_and_deleted(
    runs: &dyn RunRepository,
    progress: &dyn ProgressRepository,
) {
    let key = key("alice");
    assert_eq!(runs.find(&key).await.unwrap(), None);
    assert_eq!(runs.started_at(&key).await.unwrap(), None);
    assert!(progress.records(&key.user_id).await.unwrap().is_empty());

    let foreign = json!({ "type": "note-future", "texte": "à relire 🔑", "n": 1.5, "vide": null });
    let first = attempt(&key, None, &[hint(), foreign]);
    let saved = runs.commit(first.clone()).await.unwrap();
    assert_eq!(saved.progress, None);
    let expected = StoredRun {
        started_at: NOW,
        actions: Some(first.actions.clone()),
    };
    assert_eq!(runs.find(&key).await.unwrap(), Some(expected));
    assert_eq!(runs.started_at(&key).await.unwrap(), Some(NOW));
    let records = progress.records(&key.user_id).await.unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[MISSION].run, Some((first.score, NOW)));
    assert_eq!(records[MISSION].completed, None);

    // Sauvegarde suivante : le journal est remplacé.
    let second = RunCommit {
        updated_at: LATER,
        ..attempt(&key, Some(NOW), &[hint(), hint(), hint()])
    };
    runs.commit(second.clone()).await.unwrap();
    let actions = runs.find(&key).await.unwrap().unwrap().actions;
    assert_eq!(actions, Some(second.actions));
    let records = progress.records(&key.user_id).await.unwrap();
    assert_eq!(records[MISSION].run, Some((second.score, LATER)));

    // Un autre joueur ne voit rien et n'efface rien.
    let other = self::key("bob");
    assert_eq!(runs.find(&other).await.unwrap(), None);
    assert!(progress.records(&other.user_id).await.unwrap().is_empty());
    runs.delete(&other).await.unwrap();
    assert!(runs.find(&key).await.unwrap().is_some());

    runs.delete(&key).await.unwrap();
    runs.delete(&key).await.unwrap();
    assert_eq!(runs.find(&key).await.unwrap(), None);
}

async fn a_restarted_run_is_never_overwritten(
    runs: &dyn RunRepository,
    progress: &dyn ProgressRepository,
) {
    let key = key("alice");
    let captured = |expected_start| RunCommit {
        captured_run: Some(CapturedRun::new(0, vec![], None)),
        ..attempt(&key, expected_start, &[hint()])
    };
    // Effacée pendant le rejeu.
    let error = runs.commit(captured(Some(NOW))).await.unwrap_err();
    assert!(matches!(error, CommitError::Restarted));
    assert_eq!(runs.find(&key).await.unwrap(), None);

    // Recréée avec une autre date, ou créée par un autre onglet.
    let recreated = RunCommit {
        started_at: LATER,
        ..attempt(&key, None, &[])
    };
    runs.commit(recreated).await.unwrap();
    for expected_start in [Some(NOW), None] {
        let error = runs.commit(captured(expected_start)).await.unwrap_err();
        assert!(matches!(error, CommitError::Restarted));
    }
    let run = runs.find(&key).await.unwrap().unwrap();
    assert_eq!((run.started_at, run.actions), (LATER, Some(vec![])));
    let records = progress.records(&key.user_id).await.unwrap();
    assert_eq!(records[MISSION].completed, None);
    runs.delete(&key).await.unwrap();
}

async fn progress_never_decreases(runs: &dyn RunRepository, progress: &dyn ProgressRepository) {
    let key = key("alice");
    let capture = |hints, path: &str, fix, at| RunCommit {
        updated_at: at,
        captured_run: Some(CapturedRun::new(hints, vec![path.to_owned()], fix)),
        ..attempt(&key, None, &[])
    };
    let proper_fix = Some(FixProgress::new(false, 2));
    let revealed_fix = Some(FixProgress::new(true, 1));
    let paths = |paths: &[&str]| paths.iter().map(|path| (*path).to_owned()).collect();
    for (commit, expected) in [
        (
            capture(1, "a", None, NOW),
            MissionProgress::new(90, paths(&["a"]), None),
        ),
        (
            capture(3, "b", proper_fix, LATER),
            MissionProgress::new(90, paths(&["a", "b"]), proper_fix),
        ),
        (
            capture(0, "a", revealed_fix, LATER),
            MissionProgress::new(100, paths(&["a", "b"]), proper_fix),
        ),
        // Partie recommencée, flag pas encore retrouvé.
        (
            attempt(&key, None, &[]),
            MissionProgress::new(100, paths(&["a", "b"]), proper_fix),
        ),
    ] {
        let saved = runs.commit(commit).await.unwrap();
        assert_eq!(saved.progress, Some(expected.clone()));
        runs.delete(&key).await.unwrap();
        let records = progress.records(&key.user_id).await.unwrap();
        assert_eq!(records[MISSION].run, None);
        let completed = records[MISSION].completed.clone().unwrap();
        assert_eq!(completed.progress, expected);
        assert_eq!(completed.first_completed_at, NOW);
    }
}

fn key(user: &str) -> RunKey {
    RunKey {
        user_id: UserId::new(user),
        mission_id: MISSION.to_owned(),
    }
}

fn hint() -> Value {
    json!({ "type": "hint" })
}

/// Sauvegarde d'une partie sans flag, d'une mission à 100 XP et deux chemins.
fn attempt(key: &RunKey, expected_start: Option<Timestamp>, actions: &[Value]) -> RunCommit {
    let actions: Vec<SavedAction> = actions.iter().cloned().map(SavedAction::from).collect();
    RunCommit {
        key: key.clone(),
        expected_start,
        started_at: NOW,
        updated_at: NOW,
        score: RunScore {
            done: 1,
            total: 5,
            captured: false,
            hints_used: actions.len() as u32,
        },
        actions,
        captured_run: None,
        rules: ScoringRules::new(100, vec!["a", "b"], 2),
    }
}
