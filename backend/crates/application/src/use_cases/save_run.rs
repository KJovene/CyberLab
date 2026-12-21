use std::collections::BTreeSet;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use cyberlab_engine::game::ScoringRules;
use cyberlab_engine::mission::Mission;
use cyberlab_missions::MissionRegistry;
use thiserror::Error;

use crate::domain::journal::RunJournal;
use crate::domain::{RunCommit, RunKey, RunScore, Timestamp, UserId};
use crate::ports::{
    Clock, CommitError, ReplayFailure, ReplayInput, ReplayRunner, RunRepository, TechnicalError,
};

/// Dates de début acceptées : de 2000 inclus à 2100 exclu.
const EARLIEST_START: Timestamp = Timestamp::from_ms(946_684_800_000);
const LATEST_START: Timestamp = Timestamp::from_ms(4_102_444_800_000);

/// Vérifie une partie en la rejouant, puis l'enregistre avec la progression qu'elle rapporte.
pub struct SaveRun {
    missions: &'static MissionRegistry,
    runs: Arc<dyn RunRepository>,
    replays: Arc<dyn ReplayRunner>,
    clock: Arc<dyn Clock>,
    saving: SavingUsers,
}

/// Partie telle que le serveur l'a calculée et enregistrée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SavedRun {
    pub score: RunScore,
    /// XP de la mission, toutes parties confondues.
    pub xp_earned: u32,
    /// Date retenue : si elle diffère de la sienne, le navigateur rejoue sa partie avec elle.
    pub started_at: Timestamp,
}

#[derive(Debug, Error)]
pub enum SaveRunError {
    #[error("mission inconnue")]
    UnknownMission,
    #[error("une sauvegarde de ce joueur est déjà en cours")]
    AlreadySaving,
    #[error("partie recommencée pendant le rejeu")]
    Restarted,
    #[error("partie trop longue à rejouer")]
    TooCostly,
    #[error("moteur arrêté pendant le rejeu")]
    Crashed,
    #[error("trop de rejeux en attente")]
    Busy,
    #[error(transparent)]
    Technical(#[from] TechnicalError),
}

impl From<ReplayFailure> for SaveRunError {
    fn from(failure: ReplayFailure) -> Self {
        match failure {
            ReplayFailure::TooCostly => Self::TooCostly,
            ReplayFailure::Crashed => Self::Crashed,
            ReplayFailure::Busy => Self::Busy,
            ReplayFailure::Technical(error) => Self::Technical(error),
        }
    }
}

impl From<CommitError> for SaveRunError {
    fn from(error: CommitError) -> Self {
        match error {
            CommitError::Restarted => Self::Restarted,
            CommitError::Technical(error) => Self::Technical(error),
        }
    }
}

impl SaveRun {
    pub fn new(
        missions: &'static MissionRegistry,
        runs: Arc<dyn RunRepository>,
        replays: Arc<dyn ReplayRunner>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            missions,
            runs,
            replays,
            clock,
            saving: SavingUsers::default(),
        }
    }

    /// Réserve la seule sauvegarde que ce joueur peut faire à la fois. À demander avant même de lire la partie
    /// envoyée, qui peut être volumineuse.
    pub fn begin(&self, key: RunKey) -> Result<PendingSave, SaveRunError> {
        let mission = self
            .missions
            .get(&key.mission_id)
            .ok_or(SaveRunError::UnknownMission)?;
        let turn = self
            .saving
            .enter(&key.user_id)
            .ok_or(SaveRunError::AlreadySaving)?;
        Ok(PendingSave {
            key,
            mission,
            _turn: turn,
        })
    }

    /// `requested_start` : début de la partie selon le navigateur, retenu à la première sauvegarde seulement.
    pub async fn execute(
        &self,
        pending: PendingSave,
        journal: RunJournal,
        requested_start: Option<Timestamp>,
    ) -> Result<SavedRun, SaveRunError> {
        let PendingSave { key, mission, .. } = &pending;
        let now = self.clock.now();
        let expected_start = self.runs.started_at(key).await?;
        let started_at = expected_start.unwrap_or_else(|| accepted_start(requested_start, now));

        let outcome = self
            .replays
            .replay(ReplayInput {
                mission_id: key.mission_id.clone(),
                started_at,
                actions: journal.for_replay(),
            })
            .await?;

        let rules = ScoringRules::of(*mission);
        let saved = self
            .runs
            .commit(RunCommit {
                key: key.clone(),
                expected_start,
                started_at,
                updated_at: now,
                actions: journal.into_actions(),
                score: outcome.score,
                captured_run: outcome.captured_run,
                rules: rules.clone(),
            })
            .await?;
        Ok(SavedRun {
            score: outcome.score,
            xp_earned: saved.progress.map_or(0, |progress| rules.xp(&progress)),
            started_at,
        })
    }
}

/// La date du navigateur est gardée même si son horloge est déréglée : les deux moteurs jouent ainsi la même
/// partie, qui peut dépendre de l'heure affichée. Hors limites, celle du serveur la remplace.
fn accepted_start(requested: Option<Timestamp>, now: Timestamp) -> Timestamp {
    requested
        .filter(|start| (EARLIEST_START..LATEST_START).contains(start))
        .unwrap_or(now)
}

/// Sauvegarde réservée ; elle libère la place du joueur en disparaissant.
pub struct PendingSave {
    key: RunKey,
    mission: &'static dyn Mission,
    _turn: SavingTurn,
}

/// Joueurs dont une sauvegarde est en cours.
#[derive(Clone, Default)]
struct SavingUsers(Arc<Mutex<BTreeSet<UserId>>>);

impl SavingUsers {
    fn enter(&self, user_id: &UserId) -> Option<SavingTurn> {
        self.lock().insert(user_id.clone()).then(|| SavingTurn {
            users: self.clone(),
            user_id: user_id.clone(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, BTreeSet<UserId>> {
        // Un ensemble reste cohérent même si un fil s'est arrêté en le tenant.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct SavingTurn {
    users: SavingUsers,
    user_id: UserId,
}

impl Drop for SavingTurn {
    fn drop(&mut self) {
        self.users.lock().remove(&self.user_id);
    }
}
