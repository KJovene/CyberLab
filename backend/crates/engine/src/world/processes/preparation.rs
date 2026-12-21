//! Processus qui tournent au début de la partie.

use std::collections::BTreeSet;

use super::process::{NewProcess, Pid, Process};
use super::table::{MAX_PROCESSES, ProcessTable};
use super::unit_catalog::SYSTEM_UNITS;
use super::units::{Unit, Units};

/// La machine du joueur vient de démarrer : 14 min 23 s.
pub(in crate::world) const PLAYER_UPTIME_S: i64 = 14 * 60 + 23;
const DAY_S: i64 = 86_400;
/// Numéro du premier service en écoute.
const FIRST_SERVICE_PID: u64 = 600;
/// Numéros laissés libres après chaque service.
const GAP_BETWEEN_SERVICES: u64 = 7;
const KERNEL_THREAD_PARENT: u64 = 2;
/// Numéro habituel, nom et état des threads du noyau.
const KERNEL_THREADS: [(u64, &str, &str); 13] = [
    (3, "rcu_gp", "I<"),
    (4, "rcu_par_gp", "I<"),
    (5, "slub_flushwq", "I<"),
    (6, "netns", "I<"),
    (8, "kworker/0:0H-events_highpri", "I<"),
    (10, "mm_percpu_wq", "I<"),
    (11, "rcu_tasks_kthread", "I"),
    (13, "ksoftirqd/0", "S"),
    (14, "rcu_preempt", "I"),
    (15, "migration/0", "S"),
    (17, "cpuhp/0", "S"),
    (22, "kdevtmpfs", "S"),
    (28, "kswapd0", "S"),
];

/// Temps depuis le démarrage d'une machine qui n'est pas celle du joueur : de 2 à 11 jours, selon son adresse.
pub(in crate::world) fn server_uptime_s(ip: &str) -> i64 {
    2 * DAY_S + i64::from(fnv1a(ip)) % (9 * DAY_S)
}

/// Empreinte FNV-1a sur 32 bits d'un texte ASCII.
fn fnv1a(text: &str) -> u32 {
    text.bytes().fold(0x811c_9dc5, |hash, byte| {
        (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    })
}

impl ProcessTable {
    /// Table d'une machine démarrée à `booted_at_ms` : init, le noyau, les démons, un service par unité de
    /// `service_units`, puis les processus que la mission déclare.
    pub(in crate::world) fn at_start(
        booted_at_ms: i64,
        service_units: &[String],
        mut declared: Vec<Process>,
    ) -> Self {
        declared.truncate(MAX_PROCESSES);
        let mut boot = Boot::new(booted_at_ms, &declared);
        boot.start_kernel();
        let mut units = Units::default();
        for (name, pid) in unit_order(service_units, &declared) {
            let of_unit = |process: &&Process| process.service() == Some(name);
            let own = declared.iter().filter(of_unit).cloned().collect();
            let mut unit = Unit::new(name, own);
            if let Some(main_pid) = boot.start_unit(&unit, pid) {
                unit.mark_started(main_pid);
            }
            units.push(unit);
        }
        // La table se remplit du système d'abord.
        let mut processes = boot.processes;
        declared.truncate(MAX_PROCESSES.saturating_sub(processes.len()));
        processes.append(&mut declared);
        processes.sort_by_key(Process::pid);
        Self::new(booted_at_ms, processes, units)
    }
}

/// Unités à démarrer, sans répétition, avec le numéro habituel de leur processus principal : celles du système, celles
/// des services, puis celles que seuls des processus déclarés nomment.
fn unit_order<'a>(
    service_units: &'a [String],
    declared: &'a [Process],
) -> Vec<(&'a str, Option<u64>)> {
    let system = SYSTEM_UNITS.map(|(name, pid)| (name, Some(u64::from(pid))));
    let of_services = service_units.iter().map(String::as_str);
    let of_processes = declared.iter().filter_map(Process::service);
    let others = of_services.chain(of_processes).map(|name| (name, None));
    let mut seen = BTreeSet::new();
    let units = system.into_iter().chain(others);
    units.filter(|(name, _)| seen.insert(*name)).collect()
}

/// Démarrage d'une machine, avant le début de la partie.
struct Boot {
    booted_at_ms: i64,
    processes: Vec<Process>,
    used: BTreeSet<Pid>,
    /// Unités déjà démarrées : une par seconde, à partir de la deuxième.
    started_units: i64,
    next_service: u64,
}

impl Boot {
    fn new(booted_at_ms: i64, declared: &[Process]) -> Self {
        Self {
            booted_at_ms,
            processes: Vec::new(),
            used: declared.iter().map(Process::pid).collect(),
            started_units: 0,
            next_service: FIRST_SERVICE_PID,
        }
    }

    /// Premier numéro libre à partir de `preferred` ; `None` s'il n'y en a plus.
    fn take_pid(&mut self, preferred: u64) -> Option<Pid> {
        let mut candidate = preferred;
        loop {
            let pid = Pid::new(u32::try_from(candidate).ok()?);
            if self.used.insert(pid) {
                return Some(pid);
            }
            candidate += 1;
        }
    }

    fn add(&mut self, preferred: u64, process: NewProcess) -> Option<Pid> {
        let pid = self.take_pid(preferred)?;
        self.processes.push(process.with_pid(pid));
        Some(pid)
    }

    fn start_kernel(&mut self) {
        let boot = self.booted_at_ms;
        let nobody = Pid::new(0);
        let init = NewProcess::new("root", "/sbin/init", boot).with_sizes(168_120, 12_960);
        self.add(1, init.in_state("Ss").child_of(nobody));
        let thread = |name: &str, state: &str| {
            let process = NewProcess::new("root", format!("[{name}]"), boot);
            process.in_state(state).as_kernel_thread()
        };
        let parent = thread("kthreadd", "S").child_of(nobody);
        let Some(parent) = self.add(KERNEL_THREAD_PARENT, parent) else {
            return;
        };
        for (pid, name, state) in KERNEL_THREADS {
            self.add(pid, thread(name, state).child_of(parent));
        }
    }

    /// Lance les processus d'une unité et renvoie le numéro du principal ; `None` si les numéros manquent. Ceux que la
    /// mission déclare tournent déjà.
    fn start_unit(&mut self, unit: &Unit, usual_pid: Option<u64>) -> Option<Pid> {
        self.started_units += 1;
        if let Some(main) = unit.declared_main() {
            return Some(main.pid());
        }
        let started_at_ms = self.booted_at_ms + (self.started_units + 1) * 1_000;
        let first = usual_pid.unwrap_or(self.next_service);
        if unit.runs_check() {
            self.take_pid(first.saturating_sub(1));
        }
        let mut main = None;
        let mut next = first;
        for launch in unit.launches(started_at_ms) {
            let process = launch.process.child_of(main.unwrap_or(Pid::INIT));
            let pid = self.add(next, process)?;
            if !launch.is_child_of_main {
                main = Some(pid);
                next = u64::from(pid.get());
            }
            next += 1;
        }
        if usual_pid.is_none() {
            self.next_service = self.next_service.max(next) + GAP_BETWEEN_SERVICES;
        }
        main
    }
}
