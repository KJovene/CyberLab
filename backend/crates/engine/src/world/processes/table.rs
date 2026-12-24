use std::collections::BTreeSet;

use super::process::{NewProcess, Pid, Process};
use super::respawn::RespawnQueue;
use super::units::{Unit, Units};
use crate::events::ServiceState;

/// Processus d'une machine, au plus : au-delà, plus aucun n'est créé, comme un `fork` refusé.
pub(super) const MAX_PROCESSES: usize = 1_000;

/// Processus d'une machine et unités systemd auxquelles ils appartiennent.
///
/// Un numéro n'est jamais réutilisé.
#[derive(Debug, Clone)]
pub struct ProcessTable {
    /// Par numéro croissant.
    processes: Vec<Process>,
    /// `None` : tous les numéros ont été donnés.
    next_pid: Option<Pid>,
    booted_at_ms: i64,
    units: Units,
    respawns: RespawnQueue,
}

impl ProcessTable {
    /// `processes` : ceux qui tournent au début de la partie, par numéro croissant.
    pub(super) fn new(booted_at_ms: i64, processes: Vec<Process>, units: Units) -> Self {
        let last = processes.last().map_or(Pid::new(0), Process::pid);
        Self {
            processes,
            next_pid: last.checked_after(1),
            booted_at_ms,
            units,
            respawns: RespawnQueue::default(),
        }
    }

    /// Démarrage de la machine, en millisecondes depuis 1970.
    pub fn booted_at_ms(&self) -> i64 {
        self.booted_at_ms
    }

    /// Tous les processus, par numéro croissant.
    pub fn list(&self) -> &[Process] {
        &self.processes
    }

    pub fn get(&self, pid: Pid) -> Option<&Process> {
        let index = self.position(pid)?;
        self.processes.get(index)
    }

    /// Lance un processus ; `None` quand la table est pleine ou que les numéros sont épuisés.
    pub fn spawn(&mut self, process: NewProcess) -> Option<Pid> {
        if self.processes.len() >= MAX_PROCESSES {
            return None;
        }
        let pid = self.reserve(1)?;
        self.processes.push(process.with_pid(pid));
        Some(pid)
    }

    /// Prend `count` numéros pour des processus trop brefs pour entrer dans la table (`ps` et ceux de son tube) ;
    /// renvoie le premier, ou `None` s'il n'en reste pas assez. `reserve(0)` donne le prochain numéro.
    pub fn reserve(&mut self, count: u32) -> Option<Pid> {
        let first = self.next_pid?;
        let last = first.checked_after(count.saturating_sub(1))?;
        if count > 0 {
            self.next_pid = last.checked_after(1);
        }
        Some(first)
    }

    /// Des processus se terminent d'eux-mêmes : session fermée, programme fini. Init adopte leurs enfants ; un numéro
    /// inconnu est ignoré.
    pub fn end(&mut self, pids: &[Pid]) {
        let ended: BTreeSet<Pid> = pids.iter().copied().collect();
        self.processes
            .retain(|process| !ended.contains(&process.pid()));
        for process in &mut self.processes {
            if ended.contains(&process.parent()) {
                process.orphan();
            }
        }
    }

    /// Premier terminal libre : `pts/0`, `pts/1`…
    pub fn free_terminal(&self) -> String {
        let processes = self.processes.iter();
        let used: BTreeSet<&str> = processes.filter_map(Process::terminal).collect();
        let mut number = 0_u32;
        loop {
            let terminal = format!("pts/{number}");
            if !used.contains(terminal.as_str()) {
                return terminal;
            }
            number += 1;
        }
    }

    /// Processus principal d'une unité qui tourne : le parent des sessions qu'elle ouvre (`ssh`).
    pub fn main_pid(&self, unit: &str) -> Option<Pid> {
        let unit = self.units.find(unit)?;
        unit.main_pid().filter(|_| unit.is_active())
    }

    /// État d'une unité ; `None` si elle n'existe pas.
    pub fn unit_state(&self, unit: &str) -> Option<ServiceState> {
        self.units.find(unit).map(Unit::state)
    }

    /// Vrai si les services de cette unité répondent : elle est active et son processus principal n'est pas arrêté
    /// par un signal.
    pub(in crate::world) fn answers(&self, unit: &str) -> bool {
        let main = self.main_pid(unit).and_then(|pid| self.get(pid));
        self.unit_state(unit) == Some(ServiceState::Active)
            && !main.is_some_and(Process::is_stopped)
    }

    pub(super) fn process_mut(&mut self, pid: Pid) -> Option<&mut Process> {
        let index = self.position(pid)?;
        self.processes.get_mut(index)
    }

    fn position(&self, pid: Pid) -> Option<usize> {
        let by_pid = |process: &Process| process.pid();
        self.processes.binary_search_by_key(&pid, by_pid).ok()
    }

    pub(super) fn unit(&self, name: &str) -> Option<&Unit> {
        self.units.find(name)
    }

    pub(super) fn unit_mut(&mut self, name: &str) -> Option<&mut Unit> {
        self.units.find_mut(name)
    }

    pub(super) fn respawns_mut(&mut self) -> &mut RespawnQueue {
        &mut self.respawns
    }
}
