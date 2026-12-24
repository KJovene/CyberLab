//! Unités systemd connues du jeu : leurs programmes et leur règle de relance.

use std::borrow::Cow;

use super::process::NewProcess;
use super::signal::Signal;
use crate::world::Service;

/// Unités de toute machine et numéro habituel de leur processus principal, dans l'ordre du démarrage.
pub(super) const SYSTEM_UNITS: [(&str, u32); 5] = [
    ("systemd-journald", 233),
    ("systemd-udevd", 262),
    ("cron", 512),
    ("systemd-logind", 517),
    ("getty@tty1", 540),
];

/// Ce que systemd lance pour une unité.
#[derive(Debug, Clone)]
pub(super) struct UnitDefinition {
    restart: RestartPolicy,
    /// Un programme de contrôle (`ExecStartPre`) tourne avant le principal : il prend un numéro.
    has_check: bool,
    /// Le premier est le processus principal, les autres ses enfants.
    programs: Vec<Program>,
}

/// Règle `Restart=` : quand systemd relance une unité dont le processus principal meurt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RestartPolicy {
    Never,
    OnFailure,
    Always,
}

#[derive(Debug, Clone)]
struct Program {
    user: &'static str,
    command: Cow<'static, str>,
    virtual_kb: u64,
    resident_kb: u64,
    state: &'static str,
    terminal: Option<&'static str>,
}

/// Unité d'un service en écoute, d'après son nom et son logiciel.
pub(in crate::world) fn unit_of(service: &dyn Service) -> String {
    let software = service.version().to_lowercase();
    let runs = |name| software.contains(name);
    let unit = match service.name() {
        "ssh" => "ssh",
        _ if runs("openssh") => "ssh",
        _ if runs("apache") => "apache2",
        _ if runs("nginx") => "nginx",
        "ftp" => "vsftpd",
        _ if runs("vsftpd") => "vsftpd",
        _ if runs("mariadb") => "mariadb",
        _ if runs("mysql") => "mysql",
        other => other,
    };
    unit.to_owned()
}

impl UnitDefinition {
    /// Unité de ce nom ; à défaut, un programme installé par l'administrateur dans `/usr/local/bin`.
    pub(super) fn named(name: &str) -> Self {
        use RestartPolicy::{Always, Never, OnFailure};
        match name {
            "systemd-journald" => {
                let command = "/lib/systemd/systemd-journald";
                Self::new(Always, [root(command, 41_484, 14_848)])
            }
            "systemd-udevd" => {
                let command = "/lib/systemd/systemd-udevd";
                Self::new(Always, [root(command, 25_476, 6_464)])
            }
            "cron" => Self::new(OnFailure, [root("/usr/sbin/cron -f", 6_608, 2_732)]),
            "systemd-logind" => {
                let command = "/lib/systemd/systemd-logind";
                Self::new(Always, [root(command, 25_324, 7_988)])
            }
            "getty@tty1" => {
                let command = "/sbin/agetty -o -p -- \\u --noclear - linux";
                let getty = root(command, 5_868, 1_052).in_state("Ss+");
                Self::new(Always, [getty.on_terminal("tty1")])
            }
            "ssh" => {
                let command = "sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups";
                Self::new(OnFailure, [root(command, 15_432, 9_216)]).with_check()
            }
            "apache2" => {
                let command = "/usr/sbin/apache2 -k start";
                let worker = || Program::new("www-data", command, 1_998_736, 4_344).in_state("Sl");
                Self::new(OnFailure, [root(command, 6_644, 4_688), worker(), worker()])
            }
            "nginx" => {
                let command =
                    "nginx: master process /usr/sbin/nginx -g daemon on; master_process on;";
                let worker = Program::new("www-data", "nginx: worker process", 10_984, 3_528);
                let programs = [root(command, 10_348, 1_584), worker.in_state("S")];
                Self::new(Never, programs).with_check()
            }
            "vsftpd" => {
                let command = "/usr/sbin/vsftpd /etc/vsftpd.conf";
                Self::new(Never, [root(command, 6_820, 2_524)]).with_check()
            }
            "mysql" => {
                let server = Program::new("mysql", "/usr/sbin/mysqld", 1_780_412, 365_448);
                Self::new(OnFailure, [server.in_state("Ssl")]).with_check()
            }
            "mariadb" => {
                let server = Program::new("mysql", "/usr/sbin/mariadbd", 1_050_416, 92_836);
                Self::new(OnFailure, [server.in_state("Ssl")])
            }
            _ => {
                let command = format!("/usr/local/bin/{name}");
                Self::new(Never, [root(command, 12_052, 4_096)])
            }
        }
    }

    fn new(restart: RestartPolicy, programs: impl Into<Vec<Program>>) -> Self {
        Self {
            restart,
            has_check: false,
            programs: programs.into(),
        }
    }

    fn with_check(mut self) -> Self {
        self.has_check = true;
        self
    }

    pub(super) fn has_check(&self) -> bool {
        self.has_check
    }

    /// Son processus principal relance ses ouvriers quand ils meurent.
    pub(super) fn has_workers(&self) -> bool {
        self.programs.len() > 1
    }

    pub(super) fn restarts_after(&self, signal: Signal) -> bool {
        match self.restart {
            RestartPolicy::Never => false,
            RestartPolicy::OnFailure => !signal.is_clean_exit(),
            RestartPolicy::Always => true,
        }
    }

    /// Processus de l'unité `name`, le principal en premier, sans leur parent.
    pub(super) fn processes(
        &self,
        name: &str,
        started_at_ms: i64,
    ) -> impl Iterator<Item = NewProcess> {
        let programs = self.programs.iter();
        programs.map(move |program| program.process(started_at_ms).of_service(name))
    }
}

impl Program {
    fn new(
        user: &'static str,
        command: impl Into<Cow<'static, str>>,
        virtual_kb: u64,
        resident_kb: u64,
    ) -> Self {
        Self {
            user,
            command: command.into(),
            virtual_kb,
            resident_kb,
            state: "Ss",
            terminal: None,
        }
    }

    fn in_state(mut self, letters: &'static str) -> Self {
        self.state = letters;
        self
    }

    fn on_terminal(mut self, terminal: &'static str) -> Self {
        self.terminal = Some(terminal);
        self
    }

    fn process(&self, started_at_ms: i64) -> NewProcess {
        let process = NewProcess::new(self.user, self.command.as_ref(), started_at_ms)
            .with_sizes(self.virtual_kb, self.resident_kb)
            .in_state(self.state);
        match self.terminal {
            Some(terminal) => process.on_terminal(terminal),
            None => process,
        }
    }
}

fn root(command: impl Into<Cow<'static, str>>, virtual_kb: u64, resident_kb: u64) -> Program {
    Program::new("root", command, virtual_kb, resident_kb)
}
