use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use cyberlab_application::domain::RunScore;
use cyberlab_application::ports::{
    ReplayFailure, ReplayInput, ReplayOutcome, ReplayRunner, TechnicalError,
};
use cyberlab_engine::game::{Budget, MissionRun, Phase, ReplayError, Transcript};
use cyberlab_missions::MissionRegistry;
use tokio::sync::Semaphore;
use tokio::{task, time};

/// Temps accordé au rejeu d'une partie.
const TIME_LIMIT: Duration = Duration::from_secs(3);
const MAX_CONCURRENT: usize = 2;
/// Attente d'une place avant de répondre que le serveur est occupé.
const MAX_WAIT: Duration = Duration::from_secs(15);

/// Rejoue chaque partie dans un fil réservé aux longs calculs. Le monde simulé ne change pas de fil : il naît et
/// disparaît dans la même fonction.
pub struct ThreadReplays {
    missions: &'static MissionRegistry,
    slots: Arc<Semaphore>,
    time_limit: Duration,
    max_wait: Duration,
}

impl ThreadReplays {
    pub fn new(missions: &'static MissionRegistry) -> Self {
        Self {
            missions,
            slots: Arc::new(Semaphore::new(MAX_CONCURRENT)),
            time_limit: TIME_LIMIT,
            max_wait: MAX_WAIT,
        }
    }
}

#[async_trait]
impl ReplayRunner for ThreadReplays {
    async fn replay(&self, input: ReplayInput) -> Result<ReplayOutcome, ReplayFailure> {
        let slot = time::timeout(self.max_wait, self.slots.clone().acquire_owned())
            .await
            .map_err(|_| ReplayFailure::Busy)?
            .map_err(failed)?;
        let (missions, time_limit) = (self.missions, self.time_limit);
        let replay = task::spawn_blocking(move || {
            let _slot = slot;
            replay(missions, input, &Deadline::after(time_limit))
        });
        replay.await.map_err(failed)?
    }
}

fn replay(
    missions: &'static MissionRegistry,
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
        ReplayError::Budget => ReplayFailure::TooCostly,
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
        // La place est rendue.
        assert_eq!(replays.slots.available_permits(), MAX_CONCURRENT);
    }

    #[tokio::test]
    async fn sans_place_libre_le_serveur_se_dit_occupe() {
        let replays = ThreadReplays {
            slots: Arc::new(Semaphore::new(0)),
            max_wait: Duration::from_millis(1),
            ..ThreadReplays::new(registry())
        };
        let refused = replays.replay(solution()).await;
        assert!(matches!(refused, Err(ReplayFailure::Busy)));
    }
}
