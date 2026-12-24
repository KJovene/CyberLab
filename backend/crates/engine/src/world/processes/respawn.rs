//! Processus tués qui reviennent à l'action suivante : ceux que cron relance et les ouvriers d'un service.

use super::cron::CrontabReader;
use super::process::{NewProcess, Pid, Respawn};
use super::table::ProcessTable;
use crate::vfs::Vfs;

/// Processus qui attendent de revenir, dans l'ordre de leur mort.
#[derive(Debug, Clone, Default)]
pub(super) struct RespawnQueue {
    waiting: Vec<PendingRespawn>,
    /// Heure du dernier examen : il n'a lieu qu'une fois par pas d'horloge.
    last_check_ms: Option<i64>,
}

#[derive(Debug, Clone)]
pub(super) struct PendingRespawn {
    process: NewProcess,
    respawner: Respawner,
    died_at_ms: i64,
}

/// Qui fait revenir un processus tué.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Respawner {
    Cron,
    /// Le processus principal de l'unité, dont il était un ouvrier.
    MainProcess,
}

enum Decision {
    /// Rien ne le fait revenir pour l'instant, mais cela peut changer.
    Wait,
    /// Rien ne le fera plus revenir.
    Forget,
    Start,
}

impl RespawnQueue {
    pub(super) fn push(&mut self, respawn: PendingRespawn) {
        self.waiting.push(respawn);
    }

    /// Processus à examiner à cette heure ; aucun s'ils l'ont déjà été.
    fn take(&mut self, now_ms: i64) -> Vec<PendingRespawn> {
        if self.waiting.is_empty() || self.last_check_ms == Some(now_ms) {
            return Vec::new();
        }
        self.last_check_ms = Some(now_ms);
        std::mem::take(&mut self.waiting)
    }
}

impl PendingRespawn {
    pub(super) fn new(process: NewProcess, respawner: Respawner, died_at_ms: i64) -> Self {
        Self {
            process,
            respawner,
            died_at_ms,
        }
    }
}

impl ProcessTable {
    /// Fait revenir les processus dus à cette heure et renvoie les numéros de ceux que cron a relancés. `files` est le
    /// disque de la machine ; `charge` reçoit le nombre de caractères de chaque crontab lue pour décider.
    pub(in crate::world) fn respawn_due(
        &mut self,
        files: &Vfs,
        now_ms: i64,
        charge: &mut dyn FnMut(u64),
    ) -> Vec<Pid> {
        let mut crontabs = CrontabReader::new(files, charge);
        let mut started_by_cron = Vec::new();
        for respawn in self.respawns_mut().take(now_ms) {
            let started = match self.decide(&respawn, now_ms, &mut crontabs) {
                Decision::Forget => continue,
                Decision::Wait => None,
                Decision::Start => self.respawn_process(&respawn.process, now_ms),
            };
            match (started, respawn.respawner) {
                (None, _) => self.respawns_mut().push(respawn),
                (Some(pid), Respawner::Cron) => started_by_cron.push(pid),
                (Some(_), Respawner::MainProcess) => {}
            }
        }
        started_by_cron
    }

    fn decide(
        &self,
        respawn: &PendingRespawn,
        now_ms: i64,
        crontabs: &mut CrontabReader<'_>,
    ) -> Decision {
        let process = &respawn.process;
        let is_worker = respawn.respawner == Respawner::MainProcess;
        if is_worker && !self.is_main_process_running(process) {
            return Decision::Forget;
        }
        let is_due = now_ms > respawn.died_at_ms;
        if is_due && (is_worker || self.is_launched_by_cron(process, crontabs)) {
            Decision::Start
        } else {
            Decision::Wait
        }
    }

    /// Vrai si le processus principal dont `worker` était l'ouvrier tourne encore, comme principal de son unité.
    fn is_main_process_running(&self, worker: &NewProcess) -> bool {
        let main = worker.service().and_then(|unit| self.main_pid(unit));
        main == Some(worker.parent()) && self.get(worker.parent()).is_some()
    }

    /// Vrai si le démon cron tourne et qu'une tâche lance encore ce processus.
    fn is_launched_by_cron(&self, process: &NewProcess, crontabs: &mut CrontabReader<'_>) -> bool {
        let is_cron_active = self.main_pid("cron").is_some();
        is_cron_active
            && match process.respawn() {
                Some(Respawn::WhileCronRuns(text)) => crontabs.launches(text, process.user()),
                Some(Respawn::Always) | None => true,
            }
    }

    /// Nouveau processus à l'image de l'ancien ; init l'adopte si son parent n'existe plus. `None` : table pleine.
    fn respawn_process(&mut self, process: &NewProcess, now_ms: i64) -> Option<Pid> {
        let parent = self
            .get(process.parent())
            .map_or(Pid::INIT, |parent| parent.pid());
        self.spawn(process.clone().started_at(now_ms).child_of(parent))
    }
}
