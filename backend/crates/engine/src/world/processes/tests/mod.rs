use std::rc::Rc;

use super::*;
use crate::clock::SimClock;
use crate::events::{GameEvent, ServiceAction, ServiceState};
use crate::services::TcpService;
use crate::testing::START_MS;
use crate::vfs::{Author, Credentials, FILE_MODE, FinalLink, WriteMode};
use crate::world::{Account, Host, HostBuilder, HostId, World};

mod crontabs;
mod delivery;
mod respawn;
mod signals;
mod start;
mod table;

const SYNC: u32 = 4300;
const SYNC_COMMAND: &str = "/bin/sh /usr/local/bin/sync.sh";
const ADMIN_CRONTAB: &str = "/var/spool/cron/crontabs/admin";

fn service(port: u16, name: &str, version: &str) -> Rc<TcpService> {
    Rc::new(TcpService::new(port, name, version))
}

/// Serveur sous ssh et nginx, avec trois processus déclarés, dont une tâche que la crontab d'admin relance.
fn web_server() -> HostBuilder {
    let sync = NewProcess::new("admin", SYNC_COMMAND, START_MS - 56_000_000)
        .child_of(Pid::new(512))
        .with_cpu(Percent::tenths(975))
        .with_memory(Percent::tenths(4))
        .with_respawn(Respawn::WhileCronRuns("sync.sh".to_owned()));
    let rsync = NewProcess::new("sauvegarde", "/usr/bin/rsync --daemon", START_MS - 1_000);
    let worker = NewProcess::new("deploy", "/usr/bin/python3 /opt/app/worker.py", START_MS);
    HostBuilder::new("10.10.0.10", "web01", "Ubuntu 22.04")
        .directory("/etc/cron.d")
        .account(Account::new("admin", "S3cret!"))
        .account(Account::new("deploy", "d"))
        .service(service(22, "ssh", "OpenSSH 8.9p1"))
        .service(service(80, "http", "nginx 1.18.0"))
        .process(Pid::new(4100), rsync.in_state("Ss"))
        .process(Pid::new(4242), worker.with_cpu(Percent::tenths(12)))
        .process(Pid::new(SYNC), sync)
        .crontabs([(
            "admin",
            "# sauvegarde continue\n* * * * * /usr/local/bin/sync.sh\n",
        )])
}

/// Machine d'essai dans son monde, et l'heure qui avance.
struct Machine {
    world: World,
    id: HostId,
    steps: u64,
}

impl Machine {
    fn new(host: HostBuilder) -> Self {
        let player = HostBuilder::new("10.10.0.2", "kali", "Kali GNU/Linux");
        let world = World::new(SimClock::new(START_MS), player, vec![host]).unwrap();
        let (id, _) = world.hosts().nth(1).unwrap();
        Self {
            world,
            id,
            steps: 0,
        }
    }

    fn web_server() -> Self {
        Self::new(web_server())
    }

    fn host(&self) -> &Host {
        self.world.host(self.id)
    }

    fn table(&self) -> &ProcessTable {
        self.host().processes()
    }

    fn table_mut(&mut self) -> &mut ProcessTable {
        self.world.host_mut(self.id).processes_mut()
    }

    fn get(&self, pid: u32) -> &Process {
        self.table().get(Pid::new(pid)).unwrap()
    }

    fn has(&self, pid: u32) -> bool {
        self.table().get(Pid::new(pid)).is_some()
    }

    fn pids(&self) -> Vec<u32> {
        let processes = self.table().list().iter();
        processes.map(|process| process.pid().get()).collect()
    }

    /// Numéros des processus dont la ligne de commande contient `text`.
    fn running(&self, text: &str) -> Vec<u32> {
        let processes = self.table().list().iter();
        let running = processes.filter(|process| process.command().contains(text));
        running.map(|process| process.pid().get()).collect()
    }

    /// Ports qui répondent.
    fn ports(&self) -> Vec<u16> {
        self.host()
            .services()
            .map(|service| service.port())
            .collect()
    }

    fn signal_as(&mut self, user: &str, pid: u32, signal: Signal) -> SignalOutcome {
        let who = self.host().users().credentials_of(user).unwrap();
        let now_ms = self.world.clock().now_ms();
        self.table_mut()
            .send_signal(Pid::new(pid), signal, &who, now_ms)
    }

    /// Envoie un signal sous l'identité de root ; `signal` par son nom.
    fn signal(&mut self, pid: u32, signal: &str) -> SignalEffect {
        let signal = Signal::parse(signal).unwrap();
        match self.signal_as("root", pid, signal) {
            SignalOutcome::Sent(effect) => effect,
            refused => panic!("{refused:?}"),
        }
    }

    /// Tue un processus et renvoie ses événements.
    fn kill(&mut self, pid: u32, signal: &str) -> Vec<GameEvent> {
        match self.signal(pid, signal) {
            SignalEffect::Killed(death) => death.events(self.host().ip()),
            spared => panic!("{spared:?}"),
        }
    }

    /// Avance d'un pas d'horloge et relance ce qui doit l'être.
    fn tick(&mut self) -> Vec<GameEvent> {
        self.steps += 1;
        self.world.clock_mut().rewind(self.steps);
        self.world.respawn_due(&mut |_| {})
    }

    fn write(&mut self, path: &str, content: &str) {
        let world = Author::world(START_MS);
        let files = self.world.host_mut(self.id).files_mut();
        files
            .write(path, content, WriteMode::Replace, FILE_MODE, &world)
            .unwrap();
    }
}
