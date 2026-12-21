//! Envoi d'un signal à un processus, et ce qui s'ensuit pour son unité.

use super::process::{Pid, Process};
use super::respawn::{PendingRespawn, Respawner};
use super::signal::{Reaction, Signal};
use super::table::ProcessTable;
use crate::events::{GameEvent, ServiceAction, ServiceState};
use crate::vfs::Credentials;

/// Résultat de l'envoi d'un signal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignalOutcome {
    NoSuchProcess,
    NotPermitted,
    Sent(SignalEffect),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignalEffect {
    /// Signal 0 : le processus existe et on peut le viser.
    Probed,
    Ignored,
    Stopped,
    Continued,
    /// Le processus principal d'une unité relit sa configuration (`HUP`).
    Reloaded,
    /// Le processus est arrêté : il mourra à sa reprise.
    Postponed,
    Killed(Death),
}

/// Processus tué par un signal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Death {
    pid: Pid,
    command: String,
    signal: Signal,
    stopped_unit: Option<StoppedUnit>,
}

/// Unité dont le processus principal est mort.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoppedUnit {
    name: String,
    state: ServiceState,
}

impl Death {
    /// Signal qui l'a tué : celui qui attendait, si c'est `CONT` qui l'a délivré.
    pub fn signal(&self) -> Signal {
        self.signal
    }

    /// Unité arrêtée par cette mort ; `None` si ce n'était pas un processus principal.
    pub fn stopped_unit(&self) -> Option<&StoppedUnit> {
        self.stopped_unit.as_ref()
    }

    /// Événements à noter pour cette mort, sur la machine d'adresse `host`.
    pub fn events(&self, host: &str) -> Vec<GameEvent> {
        let killed = GameEvent::ProcessKilled {
            host: host.to_owned(),
            pid: self.pid.get(),
            command: self.command.clone(),
            signal: self.signal.name(),
        };
        let changed = self.stopped_unit.as_ref();
        let changed = changed.map(|unit| GameEvent::ServiceChanged {
            host: host.to_owned(),
            service: unit.name.clone(),
            action: ServiceAction::Killed,
            state: unit.state,
        });
        std::iter::once(killed).chain(changed).collect()
    }
}

impl StoppedUnit {
    /// Nom, sans `.service`.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// État après la relance éventuelle par systemd.
    pub fn state(&self) -> ServiceState {
        self.state
    }
}

impl ProcessTable {
    /// Envoie un signal au nom de `who`. Tuer le processus principal d'une unité arrête l'unité entière, que systemd
    /// relance selon sa règle.
    pub fn send_signal(
        &mut self,
        pid: Pid,
        signal: Signal,
        who: &Credentials,
        now_ms: i64,
    ) -> SignalOutcome {
        let is_main = self.is_main(pid);
        let Some(process) = self.process_mut(pid) else {
            return SignalOutcome::NoSuchProcess;
        };
        if !process.can_be_signaled_by(who) {
            return SignalOutcome::NotPermitted;
        }
        if signal == Signal::PROBE {
            return SignalOutcome::Sent(SignalEffect::Probed);
        }
        let mortal = match process.reaction_to(signal) {
            Reaction::Ignore => return SignalOutcome::Sent(SignalEffect::Ignored),
            Reaction::Stop => {
                process.stop();
                return SignalOutcome::Sent(SignalEffect::Stopped);
            }
            Reaction::Continue => match process.resume() {
                Some(pending) => pending,
                None => return SignalOutcome::Sent(SignalEffect::Continued),
            },
            Reaction::Die if is_main && signal == Signal::HUP => {
                return SignalOutcome::Sent(SignalEffect::Reloaded);
            }
            Reaction::Die if process.is_stopped() && signal != Signal::KILL => {
                process.postpone(signal);
                return SignalOutcome::Sent(SignalEffect::Postponed);
            }
            Reaction::Die => signal,
        };
        let process = process.clone();
        SignalOutcome::Sent(SignalEffect::Killed(self.kill(process, mortal, now_ms)))
    }

    /// Retire un processus tué, note ce qui doit revenir et arrête son unité s'il en était le principal.
    fn kill(&mut self, process: Process, signal: Signal, now_ms: i64) -> Death {
        let pid = process.pid();
        self.end(&[pid]);
        let details = process.details();
        if details.respawn().is_some() {
            let respawn = PendingRespawn::new(details.clone(), Respawner::Cron, now_ms);
            self.respawns_mut().push(respawn);
        }
        if self.is_worker(&process) {
            let worker = details.clone().without_respawn();
            self.respawns_mut()
                .push(PendingRespawn::new(worker, Respawner::MainProcess, now_ms));
        }
        Death {
            pid,
            command: process.command().to_owned(),
            signal,
            stopped_unit: self.main_process_died(&process, signal, now_ms),
        }
    }

    /// Vrai si `pid` est le dernier processus principal de son unité.
    fn is_main(&self, pid: Pid) -> bool {
        let unit = self
            .get(pid)
            .and_then(Process::service)
            .and_then(|name| self.unit(name));
        unit.is_some_and(|unit| unit.main_pid() == Some(pid))
    }

    /// Ouvrier d'une unité active, que son processus principal remplace.
    fn is_worker(&self, process: &Process) -> bool {
        let unit = process.service().and_then(|name| self.unit(name));
        unit.is_some_and(|unit| {
            unit.is_active()
                && unit.main_pid() != Some(process.pid())
                && unit.main_pid() == Some(process.parent())
                && unit.definition().has_workers()
        })
    }

    /// Si `process` était le principal d'une unité active, arrête celle-ci, puis la relance selon sa règle.
    fn main_process_died(
        &mut self,
        process: &Process,
        signal: Signal,
        now_ms: i64,
    ) -> Option<StoppedUnit> {
        let name = process.service()?;
        let unit = self.unit(name)?;
        if !unit.is_active() || unit.main_pid() != Some(process.pid()) {
            return None;
        }
        let restarts = unit.definition().restarts_after(signal);
        let state = if signal.is_clean_exit() {
            ServiceState::Inactive
        } else {
            ServiceState::Failed
        };
        self.stop_unit(name, state);
        if restarts {
            self.start_unit(name, now_ms);
        }
        Some(StoppedUnit {
            name: name.to_owned(),
            state: self.unit_state(name).unwrap_or(state),
        })
    }
}
