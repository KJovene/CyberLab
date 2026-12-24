//! Unités systemd d'une machine : ce qu'elles lancent, et si elles tournent.

use std::collections::BTreeSet;

use super::process::{NewProcess, Pid, Process};
use super::table::ProcessTable;
use super::unit_catalog::UnitDefinition;
use crate::events::ServiceState;

/// Unités d'une machine, dans l'ordre du démarrage.
#[derive(Debug, Clone, Default)]
pub(super) struct Units(Vec<Unit>);

#[derive(Debug, Clone)]
pub(super) struct Unit {
    name: String,
    definition: UnitDefinition,
    /// Processus que la mission déclare pour elle ; vide : ceux de la définition.
    declared: Vec<Process>,
    state: ServiceState,
    main_pid: Option<Pid>,
}

/// Processus à lancer pour une unité.
pub(super) struct Launch {
    pub(super) process: NewProcess,
    /// Son parent est le processus principal ; sinon, init.
    pub(super) is_child_of_main: bool,
}

impl Units {
    pub(super) fn push(&mut self, unit: Unit) {
        self.0.push(unit);
    }

    pub(super) fn find(&self, name: &str) -> Option<&Unit> {
        self.0.iter().find(|unit| unit.name == name)
    }

    pub(super) fn find_mut(&mut self, name: &str) -> Option<&mut Unit> {
        self.0.iter_mut().find(|unit| unit.name == name)
    }
}

impl Unit {
    /// Unité encore arrêtée. `declared` : ses processus, si la mission les décrit.
    pub(super) fn new(name: &str, declared: Vec<Process>) -> Self {
        Self {
            name: name.to_owned(),
            definition: UnitDefinition::named(name),
            declared,
            state: ServiceState::Inactive,
            main_pid: None,
        }
    }

    pub(super) fn is_active(&self) -> bool {
        self.state == ServiceState::Active
    }

    pub(super) fn state(&self) -> ServiceState {
        self.state
    }

    /// Dernier processus principal, même s'il ne tourne plus.
    pub(super) fn main_pid(&self) -> Option<Pid> {
        self.main_pid
    }

    pub(super) fn definition(&self) -> &UnitDefinition {
        &self.definition
    }

    pub(super) fn mark_started(&mut self, main_pid: Pid) {
        self.state = ServiceState::Active;
        self.main_pid = Some(main_pid);
    }

    /// Arrêtée, proprement (`Inactive`) ou en échec (`Failed`) ; le dernier processus principal reste noté.
    pub(super) fn mark_stopped(&mut self, state: ServiceState) {
        self.state = state;
    }

    /// Processus principal parmi ceux que la mission déclare : le premier dont le parent n'est pas de l'unité.
    pub(super) fn declared_main(&self) -> Option<&Process> {
        let pids: BTreeSet<Pid> = self.declared.iter().map(Process::pid).collect();
        let mut processes = self.declared.iter();
        let main = processes.find(|process| !pids.contains(&process.parent()));
        main.or(self.declared.first())
    }

    /// Vrai si un programme de contrôle prend un numéro avant le processus principal.
    pub(super) fn runs_check(&self) -> bool {
        self.declared.is_empty() && self.definition.has_check()
    }

    /// Processus à lancer pour démarrer l'unité, le principal en premier.
    pub(super) fn launches(&self, now_ms: i64) -> Vec<Launch> {
        let Some(main) = self.declared_main() else {
            let processes = self.definition.processes(&self.name, now_ms).enumerate();
            let launches = processes.map(|(index, process)| Launch {
                process,
                is_child_of_main: index > 0,
            });
            return launches.collect();
        };
        let others = self
            .declared
            .iter()
            .filter(|process| process.pid() != main.pid());
        std::iter::once(main)
            .chain(others)
            .map(|process| Launch {
                process: process.details().clone().started_at(now_ms),
                is_child_of_main: process.parent() == main.pid(),
            })
            .collect()
    }
}

impl ProcessTable {
    /// Démarre une unité arrêtée, avec de nouveaux processus. Elle échoue si la table est pleine.
    pub(super) fn start_unit(&mut self, name: &str, now_ms: i64) {
        let Some(unit) = self.unit(name) else {
            return;
        };
        let runs_check = unit.runs_check();
        let launches = unit.launches(now_ms);
        if runs_check {
            self.reserve(1);
        }
        let mut main_pid = None;
        for launch in launches {
            let parent = main_pid.filter(|_| launch.is_child_of_main);
            let process = launch.process.child_of(parent.unwrap_or(Pid::INIT));
            let Some(pid) = self.spawn(process) else {
                break;
            };
            main_pid.get_or_insert(pid);
        }
        if let Some(unit) = self.unit_mut(name) {
            match main_pid {
                Some(pid) => unit.mark_started(pid),
                None => unit.mark_stopped(ServiceState::Failed),
            }
        }
    }

    /// Arrête une unité et tous ses processus ; `state` dit comment elle finit.
    pub(super) fn stop_unit(&mut self, name: &str, state: ServiceState) {
        let of_unit = |process: &&Process| process.service() == Some(name);
        let processes = self.list().iter().filter(of_unit);
        let pids: Vec<Pid> = processes.map(Process::pid).collect();
        self.end(&pids);
        if let Some(unit) = self.unit_mut(name) {
            unit.mark_stopped(state);
        }
    }
}
