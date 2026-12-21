//! Un processus et ce que `ps` en montre.

use std::fmt;

use super::percent::Percent;
use super::signal::{Reaction, Signal};
use crate::vfs::Credentials;

/// Longueur du nom court d'un processus.
const SHORT_NAME_LENGTH: usize = 15;
const SHELLS: [&str; 5] = ["bash", "sh", "dash", "zsh", "rbash"];
/// `%CPU` à partir duquel un processus sans état déclaré est montré en train de calculer.
const BUSY: Percent = Percent::tenths(500);

/// Numéro d'un processus.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Pid(u32);

/// Ce qui fait revenir un processus tué, sous un nouveau numéro, à l'action suivante.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Respawn {
    Always,
    /// Tant qu'une tâche de cron de son utilisateur lance une commande qui contient ce texte.
    WhileCronRuns(String),
}

/// Processus décrit, sans numéro : ce qu'une mission déclare, ce qu'un programme lance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewProcess {
    parent: Pid,
    user: String,
    command: String,
    started_at_ms: i64,
    cpu: Percent,
    memory: Option<Percent>,
    sizes: Option<MemorySizes>,
    state: Option<String>,
    terminal: Option<String>,
    origin: Option<String>,
    service: Option<String>,
    respawn: Option<Respawn>,
    is_kernel_thread: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct MemorySizes {
    virtual_kb: u64,
    resident_kb: u64,
}

/// Processus d'une machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Process {
    pid: Pid,
    details: NewProcess,
    is_stopped: bool,
    /// Signal mortel reçu à l'arrêt, exécuté à la reprise.
    pending: Option<Signal>,
}

impl Pid {
    /// Premier processus de la machine, qui adopte les orphelins.
    pub const INIT: Self = Self(1);

    pub const fn new(number: u32) -> Self {
        Self(number)
    }

    pub const fn get(self) -> u32 {
        self.0
    }

    /// Numéro qui suit de `count` celui-ci ; `None` au-delà du dernier.
    pub(super) fn checked_after(self, count: u32) -> Option<Self> {
        self.0.checked_add(count).map(Self)
    }
}

impl fmt::Display for Pid {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(formatter)
    }
}

impl NewProcess {
    /// Processus lancé par init, sans terminal, qui ne consomme rien. `started_at_ms` : millisecondes depuis 1970.
    pub fn new(user: impl Into<String>, command: impl Into<String>, started_at_ms: i64) -> Self {
        Self {
            parent: Pid::INIT,
            user: user.into(),
            command: command.into(),
            started_at_ms,
            cpu: Percent::default(),
            memory: None,
            sizes: None,
            state: None,
            terminal: None,
            origin: None,
            service: None,
            respawn: None,
            is_kernel_thread: false,
        }
    }

    pub fn child_of(mut self, parent: Pid) -> Self {
        self.parent = parent;
        self
    }

    pub fn with_cpu(mut self, cpu: Percent) -> Self {
        self.cpu = cpu;
        self
    }

    /// `%MEM` ; par défaut, celui de la mémoire résidente.
    pub fn with_memory(mut self, memory: Percent) -> Self {
        self.memory = Some(memory);
        self
    }

    /// Mémoire virtuelle et résidente, en Kio ; par défaut, déduites de `%MEM`.
    pub fn with_sizes(mut self, virtual_kb: u64, resident_kb: u64) -> Self {
        self.sizes = Some(MemorySizes {
            virtual_kb,
            resident_kb,
        });
        self
    }

    /// Lettres de la colonne `STAT` (`Ss+`) ; par défaut `R` ou `S`, selon `%CPU`.
    pub fn in_state(mut self, letters: impl Into<String>) -> Self {
        self.state = Some(letters.into());
        self
    }

    /// Terminal, sans `/dev/` : `pts/0`.
    pub fn on_terminal(mut self, terminal: impl Into<String>) -> Self {
        self.terminal = Some(terminal.into());
        self
    }

    /// Adresse d'où vient la session (`who`).
    pub fn from_address(mut self, ip: impl Into<String>) -> Self {
        self.origin = Some(ip.into());
        self
    }

    /// Unité systemd à laquelle il appartient, sans `.service`.
    pub fn of_service(mut self, unit: impl Into<String>) -> Self {
        self.service = Some(unit.into());
        self
    }

    pub fn with_respawn(mut self, respawn: Respawn) -> Self {
        self.respawn = Some(respawn);
        self
    }

    /// Thread du noyau : aucun signal ne l'atteint.
    pub fn as_kernel_thread(mut self) -> Self {
        self.is_kernel_thread = true;
        self
    }

    /// Lui donne un numéro sans l'ajouter à une table : `ps` se montre ainsi lui-même.
    pub fn with_pid(self, pid: Pid) -> Process {
        Process {
            pid,
            details: self,
            is_stopped: false,
            pending: None,
        }
    }

    pub(super) fn started_at(mut self, now_ms: i64) -> Self {
        self.started_at_ms = now_ms;
        self
    }

    pub(super) fn without_respawn(mut self) -> Self {
        self.respawn = None;
        self
    }

    pub(super) fn parent(&self) -> Pid {
        self.parent
    }

    pub(super) fn user(&self) -> &str {
        &self.user
    }

    pub(super) fn service(&self) -> Option<&str> {
        self.service.as_deref()
    }

    pub(super) fn respawn(&self) -> Option<&Respawn> {
        self.respawn.as_ref()
    }
}

impl Process {
    pub fn pid(&self) -> Pid {
        self.pid
    }

    /// Numéro du parent ; 0 pour init et le premier thread du noyau.
    pub fn parent(&self) -> Pid {
        self.details.parent
    }

    pub fn user(&self) -> &str {
        &self.details.user
    }

    /// Ligne de commande complète.
    pub fn command(&self) -> &str {
        &self.details.command
    }

    pub fn started_at_ms(&self) -> i64 {
        self.details.started_at_ms
    }

    pub fn cpu(&self) -> Percent {
        self.details.cpu
    }

    pub fn memory(&self) -> Percent {
        let resident = self.details.sizes.map(|sizes| sizes.resident_kb);
        let deduced = || resident.map(Percent::of_memory).unwrap_or_default();
        self.details.memory.unwrap_or_else(deduced)
    }

    pub fn terminal(&self) -> Option<&str> {
        self.details.terminal.as_deref()
    }

    /// Adresse d'où vient la session.
    pub fn origin(&self) -> Option<&str> {
        self.details.origin.as_deref()
    }

    /// Unité systemd, sans `.service`.
    pub fn service(&self) -> Option<&str> {
        self.details.service()
    }

    pub fn is_stopped(&self) -> bool {
        self.is_stopped
    }

    /// Nom court, de 15 caractères au plus : `sshd`, `bash`, `kthreadd`.
    pub fn short_name(&self) -> String {
        let command = self.command();
        let name = if self.details.is_kernel_thread {
            let name = command.strip_prefix('[').unwrap_or(command);
            name.strip_suffix(']').unwrap_or(name)
        } else {
            let program = command.split(' ').next().unwrap_or_default();
            let program = program.strip_prefix('-').unwrap_or(program);
            let program = program.strip_suffix(':').unwrap_or(program);
            program.rsplit('/').next().unwrap_or(program)
        };
        name.chars().take(SHORT_NAME_LENGTH).collect()
    }

    /// Lettres de la colonne `STAT` ; la première devient `T` quand le processus est arrêté.
    pub fn state(&self) -> String {
        let busy = if self.cpu() >= BUSY { "R" } else { "S" };
        let letters = self.details.state.as_deref().unwrap_or(busy);
        if self.is_stopped {
            let flags: String = letters.chars().skip(1).collect();
            format!("T{flags}")
        } else {
            letters.to_owned()
        }
    }

    /// Mémoire résidente, en Kio.
    pub fn resident_kb(&self) -> u64 {
        match self.details.sizes {
            Some(sizes) => sizes.resident_kb,
            None if self.details.is_kernel_thread => 0,
            None => self.memory().as_resident_kb(),
        }
    }

    /// Mémoire virtuelle, en Kio.
    pub fn virtual_kb(&self) -> u64 {
        match self.details.sizes {
            Some(sizes) => sizes.virtual_kb,
            None if self.details.is_kernel_thread => 0,
            None => (self.resident_kb() as f64 * 1.8).round() as u64 + 4_096,
        }
    }

    /// Temps de processeur consommé, en secondes : `%CPU` de sa durée de vie.
    pub fn cpu_seconds(&self, now_ms: i64) -> u64 {
        let age_ms = now_ms.saturating_sub(self.started_at_ms()).max(0);
        (self.cpu().as_f64() * age_ms as f64 / 100_000.0) as u64
    }

    /// Shell ouvert dans un terminal.
    pub fn is_interactive_shell(&self) -> bool {
        self.terminal().is_some() && SHELLS.contains(&self.short_name().as_str())
    }

    /// Root vise tous les processus ; les autres, seulement les leurs.
    pub fn can_be_signaled_by(&self, who: &Credentials) -> bool {
        who.is_root() || self.user() == who.user()
    }

    /// Ce que le processus fait de ce signal. Init et les threads du noyau n'en reçoivent aucun.
    pub fn reaction_to(&self, signal: Signal) -> Reaction {
        let is_unreachable = self.details.is_kernel_thread || self.pid == Pid::INIT;
        if is_unreachable || (signal.is_ignored_by_shells() && self.is_interactive_shell()) {
            Reaction::Ignore
        } else {
            signal.default_reaction()
        }
    }

    pub(super) fn details(&self) -> &NewProcess {
        &self.details
    }

    /// Confie le processus à init.
    pub(super) fn orphan(&mut self) {
        self.details.parent = Pid::INIT;
    }

    pub(super) fn stop(&mut self) {
        self.is_stopped = true;
    }

    /// Garde un signal mortel pour la reprise.
    pub(super) fn postpone(&mut self, signal: Signal) {
        self.pending = Some(signal);
    }

    /// Reprend le processus ; renvoie le signal qui l'attendait.
    pub(super) fn resume(&mut self) -> Option<Signal> {
        self.is_stopped = false;
        self.pending.take()
    }
}
