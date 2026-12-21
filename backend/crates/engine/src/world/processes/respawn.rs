//! Processus tués qui reviennent à l'action suivante : ceux que cron relance et les ouvriers d'un service.

use super::cron::CrontabReader;
use super::process::{NewProcess, Pid, Respawn};
use super::table::ProcessTable;
use crate::vfs::Vfs;

/// Processus qui attendent d'être relancés, dans l'ordre de leur mort.
#[derive(Debug, Default)]
pub(super) struct RespawnQueue {
    waiting: Vec<Relaunch>,
    /// Heure du dernier examen : il n'a lieu qu'une fois par pas d'horloge.
    last_check_ms: Option<i64>,
}

#[derive(Debug)]
pub(super) struct Relaunch {
    process: NewProcess,
    relauncher: Relauncher,
    died_at_ms: i64,
}

/// Qui relance un processus tué.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Relauncher {
    Cron,
    /// Le processus principal de l'unité, dont il était un ouvrier.
    MainProcess,
}

enum Decision {
    /// Rien ne le relance pour l'instant, mais cela peut changer.
    Wait,
    /// Rien ne le relancera plus.
    Forget,
    Start,
}

impl RespawnQueue {
    pub(super) fn push(&mut self, relaunch: Relaunch) {
        self.waiting.push(relaunch);
    }

    /// Relances à examiner à cette heure ; aucune si elles l'ont déjà été.
    fn take(&mut self, now_ms: i64) -> Vec<Relaunch> {
        if self.waiting.is_empty() || self.last_check_ms == Some(now_ms) {
            return Vec::new();
        }
        self.last_check_ms = Some(now_ms);
        std::mem::take(&mut self.waiting)
    }
}

impl Relaunch {
    pub(super) fn new(process: NewProcess, relauncher: Relauncher, died_at_ms: i64) -> Self {
        Self {
            process,
            relauncher,
            died_at_ms,
        }
    }
}

impl ProcessTable {
    /// Relance les processus dus à cette heure et renvoie les numéros de ceux que cron a relancés. `files` est le
    /// disque de la machine ; `charge` reçoit le nombre de caractères de chaque crontab lue pour décider.
    pub(in crate::world) fn respawn_due(
        &mut self,
        files: &Vfs,
        now_ms: i64,
        charge: &mut dyn FnMut(u64),
    ) -> Vec<Pid> {
        let mut crontabs = CrontabReader::new(files, charge);
        let mut started_by_cron = Vec::new();
        for relaunch in self.respawns.take(now_ms) {
            let started = match self.decide(&relaunch, now_ms, &mut crontabs) {
                Decision::Forget => continue,
                Decision::Wait => None,
                Decision::Start => self.relaunch(&relaunch.process, now_ms),
            };
            match (started, relaunch.relauncher) {
                (None, _) => self.respawns.push(relaunch),
                (Some(pid), Relauncher::Cron) => started_by_cron.push(pid),
                (Some(_), Relauncher::MainProcess) => {}
            }
        }
        started_by_cron
    }

    fn decide(
        &self,
        relaunch: &Relaunch,
        now_ms: i64,
        crontabs: &mut CrontabReader<'_>,
    ) -> Decision {
        let process = &relaunch.process;
        let is_worker = relaunch.relauncher == Relauncher::MainProcess;
        let main = || process.service().and_then(|unit| self.main_pid(unit));
        if is_worker && main() != Some(process.parent()) {
            return Decision::Forget;
        }
        let is_due = now_ms > relaunch.died_at_ms;
        if is_due && (is_worker || self.is_launched_by_cron(process, crontabs)) {
            Decision::Start
        } else {
            Decision::Wait
        }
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
    fn relaunch(&mut self, process: &NewProcess, now_ms: i64) -> Option<Pid> {
        let parent = self
            .get(process.parent())
            .map_or(Pid::INIT, |parent| parent.pid());
        self.spawn(process.clone().started_at(now_ms).child_of(parent))
    }
}
