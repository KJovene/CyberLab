use std::time::{Duration, Instant};

use async_trait::async_trait;
use cyberlab_application::domain::RunScore;
use cyberlab_application::ports::{
    ReplayFailure, ReplayInput, ReplayOutcome, ReplayRunner, TechnicalError,
};
use cyberlab_engine::game::{MissionRun, Phase, ReplayError, Transcript};
use cyberlab_engine::limits::Budget;
use cyberlab_missions::MissionRegistry;

use crate::blocking::{BlockingLane, LaneError};

const MAX_CONCURRENT: usize = 2;
const MAX_QUEUED: usize = 16;
/// Attente d'une place avant de répondre que le serveur est occupé.
const MAX_WAIT: Duration = Duration::from_secs(15);

/// Rejoue chaque partie dans un fil réservé aux longs calculs. Le monde simulé ne change pas de fil : il naît et
/// disparaît dans la même fonction.
pub struct ThreadReplays {
    missions: &'static MissionRegistry,
    lane: BlockingLane,
    time_limit: Duration,
}

impl ThreadReplays {
    /// Temps accordé au rejeu d'une partie.
    pub const TIME_LIMIT: Duration = Duration::from_secs(3);

    pub fn new(missions: &'static MissionRegistry) -> Self {
        Self {
            missions,
            lane: BlockingLane::new(MAX_CONCURRENT, MAX_QUEUED, MAX_WAIT),
            time_limit: Self::TIME_LIMIT,
        }
    }

    async fn apart(
        &self,
        work: impl FnOnce() -> Result<ReplayOutcome, ReplayFailure> + Send + 'static,
    ) -> Result<ReplayOutcome, ReplayFailure> {
        self.lane.run(work).await.map_err(|error| match error {
            LaneError::Busy => ReplayFailure::Busy,
            LaneError::Crashed => ReplayFailure::Crashed,
        })?
    }
}

#[async_trait]
impl ReplayRunner for ThreadReplays {
    async fn replay(&self, input: ReplayInput) -> Result<ReplayOutcome, ReplayFailure> {
        let (missions, time_limit) = (self.missions, self.time_limit);
        let work = move || replay(missions, input, &Deadline::after(time_limit));
        self.apart(work).await
    }
}

/// Rejoue une partie dans le fil courant, tant que `budget` n'est pas épuisé.
pub fn replay(
    missions: &MissionRegistry,
    input: ReplayInput,
    budget: &dyn Budget,
) -> Result<ReplayOutcome, ReplayFailure> {
    let mission = missions
        .get(&input.mission_id)
        .ok_or_else(|| failed("mission inconnue"))?;
    let run = MissionRun::restore(
        mission,
        input.started_at.as_ms(),
        input.actions,
        Transcript::disabled(),
        budget,
    )
    .map_err(|error| match error {
        // Le shell retient lui-même les limites d'une ligne : seul le budget arrive ici.
        ReplayError::Interrupted(_) => ReplayFailure::TooCostly,
        ReplayError::World(error) => failed(error),
    })?;
    let state = run.state();
    Ok(ReplayOutcome {
        score: RunScore {
            done: state.done,
            total: state.total,
            captured: state.phase == Phase::Captured,
            hints_used: state.hints_used,
        },
        captured_run: run.captured_run(),
    })
}

fn failed(error: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> ReplayFailure {
    TechnicalError::new("rejeu d'une partie", error).into()
}

/// Budget mesuré à l'horloge réelle, que le moteur ne lit pas lui-même.
struct Deadline {
    start: Instant,
    limit: Duration,
}

impl Deadline {
    fn after(limit: Duration) -> Self {
        Self {
            start: Instant::now(),
            limit,
        }
    }
}

impl Budget for Deadline {
    fn exhausted(&self) -> bool {
        self.start.elapsed() > self.limit
    }
}

#[cfg(test)]
mod tests {
    use cyberlab_application::domain::Timestamp;
    use cyberlab_engine::game::{CapturedRun, RunAction, SavedAction};
    use cyberlab_missions::registry;

    use super::*;

    const SOLUTION: [&str; 5] = [
        "cat mission.txt",
        "nmap 10.10.0.10",
        "curl http://10.10.0.10/",
        r#"curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login"#,
        "submit CYBERLAB{premier_contact_reussi}",
    ];

    fn solution() -> ReplayInput {
        let lines = SOLUTION.map(|line| {
            let line = line.to_owned();
            SavedAction::Known(RunAction::Cmd { line })
        });
        let mut actions = vec![SavedAction::Known(RunAction::Hint)];
        actions.extend(lines);
        ReplayInput {
            mission_id: "initiation".to_owned(),
            started_at: Timestamp::from_ms(1_796_736_720_000),
            actions,
        }
    }

    #[tokio::test]
    async fn la_solution_rejouee_valide_la_mission() {
        let outcome = ThreadReplays::new(registry()).replay(solution()).await;
        let outcome = outcome.unwrap();
        assert_eq!(
            outcome.score,
            RunScore {
                done: 5,
                total: 5,
                captured: true,
                hints_used: 1
            }
        );
        let paths = vec!["commentaire-html".to_owned()];
        assert_eq!(outcome.captured_run, Some(CapturedRun::new(1, paths, None)));
    }

    #[tokio::test]
    async fn un_rejeu_trop_long_est_arrete() {
        let replays = ThreadReplays {
            time_limit: Duration::ZERO,
            ..ThreadReplays::new(registry())
        };
        let stopped = replays.replay(solution()).await;
        assert!(matches!(stopped, Err(ReplayFailure::TooCostly)));
    }

    #[tokio::test]
    async fn un_arret_du_moteur_est_distingue_d_un_serveur_occupe() {
        let replays = ThreadReplays::new(registry());
        let stopped = replays.apart(|| panic!("moteur arrêté")).await;
        assert!(matches!(stopped, Err(ReplayFailure::Crashed)));
        assert!(replays.replay(solution()).await.is_ok());
    }

    #[test]
    fn les_limites_sont_celles_de_l_application_actuelle() {
        assert_eq!((MAX_CONCURRENT, MAX_QUEUED), (2, 16));
        let time_limit = ThreadReplays::new(registry()).time_limit;
        assert_eq!((time_limit.as_secs(), MAX_WAIT.as_secs()), (3, 15));
    }

    #[tokio::test]
    async fn sans_place_libre_le_serveur_se_dit_occupe() {
        let replays = ThreadReplays {
            lane: BlockingLane::new(0, 0, MAX_WAIT),
            ..ThreadReplays::new(registry())
        };
        let refused = replays.replay(solution()).await;
        assert!(matches!(refused, Err(ReplayFailure::Busy)));
    }
}
