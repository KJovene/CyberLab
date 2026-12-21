use std::sync::Arc;
use std::time::Duration;

use thiserror::Error;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::{task, time};

/// File pour un genre de longs calculs, faits à l'écart des fils qui répondent aux requêtes. Peu tournent à la fois,
/// et l'attente est limitée en nombre et en durée : un afflux ne ralentit pas le serveur sans fin.
pub struct BlockingLane {
    slots: Arc<Semaphore>,
    queue: Semaphore,
    max_wait: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum LaneError {
    /// File pleine, ou attente trop longue.
    #[error("trop de calculs en attente")]
    Busy,
    /// Le calcul s'est arrêté sur une erreur interne. Son message n'est pas repris : il peut citer le joueur.
    #[error("calcul arrêté par une erreur interne")]
    Crashed,
}

impl BlockingLane {
    pub fn new(concurrent: usize, queued: usize, max_wait: Duration) -> Self {
        Self {
            slots: Arc::new(Semaphore::new(concurrent)),
            queue: Semaphore::new(queued),
            max_wait,
        }
    }

    pub async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, LaneError> {
        let slot = self.enter().await?;
        // La place est rendue à la fin du calcul, même si la requête a été abandonnée entre-temps.
        let work = task::spawn_blocking(move || {
            let _slot = slot;
            work()
        });
        work.await.map_err(|_| LaneError::Crashed)
    }

    async fn enter(&self) -> Result<OwnedSemaphorePermit, LaneError> {
        if let Ok(slot) = self.slots.clone().try_acquire_owned() {
            return Ok(slot);
        }
        let _place = self.queue.try_acquire().map_err(|_| LaneError::Busy)?;
        let slot = time::timeout(self.max_wait, self.slots.clone().acquire_owned()).await;
        slot.map_err(|_| LaneError::Busy)?
            .map_err(|_| LaneError::Busy)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::sync::mpsc::{Receiver, Sender, channel};

    use super::*;

    const LONG: Duration = Duration::from_secs(10);

    async fn wait_until(is_done: impl Fn() -> bool) {
        let done = async {
            while !is_done() {
                task::yield_now().await;
            }
        };
        time::timeout(LONG, done).await.unwrap();
    }

    /// Calcul qui dure jusqu'à ce que le test le libère.
    struct Gate {
        release: Sender<()>,
        released: Arc<Mutex<Receiver<()>>>,
        started: Arc<Semaphore>,
    }

    impl Gate {
        fn new() -> Self {
            let (release, released) = channel();
            Self {
                release,
                released: Arc::new(Mutex::new(released)),
                started: Arc::new(Semaphore::new(0)),
            }
        }

        fn work(&self) -> impl FnOnce() + Send + 'static {
            let (released, started) = (self.released.clone(), self.started.clone());
            move || {
                started.add_permits(1);
                released.lock().unwrap().recv_timeout(LONG).unwrap();
            }
        }

        async fn wait_for_start(&self) {
            time::timeout(LONG, self.started.acquire())
                .await
                .unwrap()
                .unwrap()
                .forget();
        }
    }

    #[tokio::test]
    async fn seuls_quelques_calculs_tournent_et_attendent() {
        let lane = Arc::new(BlockingLane::new(1, 1, LONG));
        let gate = Gate::new();
        let spawn = |work| {
            let lane = lane.clone();
            tokio::spawn(async move { lane.run(work).await })
        };
        let running = spawn(gate.work());
        gate.wait_for_start().await;
        let waiting = spawn(gate.work());
        wait_until(|| lane.queue.available_permits() == 0).await;
        assert_eq!(gate.started.available_permits(), 0);
        assert_eq!(lane.run(|| ()).await, Err(LaneError::Busy));

        // Le premier libère sa place : le second commence.
        gate.release.send(()).unwrap();
        gate.wait_for_start().await;
        gate.release.send(()).unwrap();
        assert_eq!(running.await.unwrap(), Ok(()));
        assert_eq!(waiting.await.unwrap(), Ok(()));
        assert_eq!(lane.run(|| 7).await, Ok(7));
    }

    #[tokio::test]
    async fn l_attente_d_une_place_est_limitee() {
        let lane = BlockingLane::new(0, 1, Duration::from_millis(5));
        for _ in 0..2 {
            assert_eq!(lane.run(|| ()).await, Err(LaneError::Busy));
        }
    }

    #[tokio::test]
    async fn un_calcul_abandonne_garde_sa_place_jusqu_a_sa_fin() {
        let lane = BlockingLane::new(1, 0, LONG);
        let gate = Gate::new();
        tokio::select! {
            _ = lane.run(gate.work()) => panic!("calcul terminé trop tôt"),
            () = gate.wait_for_start() => {}
        }
        assert_eq!(lane.run(|| ()).await, Err(LaneError::Busy));
        gate.release.send(()).unwrap();
        wait_until(|| lane.slots.available_permits() == 1).await;
        assert_eq!(lane.run(|| 7).await, Ok(7));
    }

    #[tokio::test]
    async fn un_calcul_qui_s_arrete_en_erreur_rend_sa_place() {
        let lane = BlockingLane::new(1, 0, LONG);
        let crashed = lane.run(|| panic!("ligne du joueur")).await;
        let error: LaneError = crashed.unwrap_err();
        assert_eq!(error, LaneError::Crashed);
        assert!(!error.to_string().contains("joueur"));
        assert_eq!(lane.run(|| 7).await, Ok(7));
    }
}
