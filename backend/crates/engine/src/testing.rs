//! Monde et mission d'essai, communs aux tests du moteur.

use std::cell::Cell;
use std::rc::Rc;

use crate::clock::SimClock;
use crate::commands::{Command, CommandContext, CommandRegistry, CommandResult, Manual};
use crate::events::{EventLog, GameEvent};
use crate::limits::{Budget, Interruption, Unlimited};
use crate::mission::{FlagPath, Game, Mission, Objective, has_captured_flag};
use crate::services::TcpService;
use crate::services::http::HttpService;
use crate::shell::{ExecOutput, Input, Session, Shell};
use crate::world::{
    Account, Host, HostBuilder, HttpResponse, NewProcess, NodeAttributes, Percent, Pid, Process,
    Respawn, World, WorldError,
};

/// 8 décembre 2026, 13 h 32 UTC.
pub(crate) const START_MS: i64 = 1_796_736_720_000;

/// Machine du joueur : `mission.txt` et `w.txt`, un fichier aux lignes et caractères particuliers.
pub(crate) fn player_machine() -> HostBuilder {
    HostBuilder::new("10.10.0.2", "kali", "Kali GNU/Linux")
        .file("/home/recrue/mission.txt", "Bienvenue")
        .file("/home/recrue/w.txt", "a\tb\r\n\n\n\nfin")
}

/// Règles de sudoers : le joueur devient qui il veut, sans mot de passe.
pub(crate) const NO_PASSWORD: &str = "root ALL=(ALL:ALL) ALL\nrecrue ALL=(ALL:ALL) NOPASSWD: ALL\n";

/// Machine du joueur avec un second compte, `admin` : lui seul lit `/srv/partage/secret.txt`. Root est verrouillé.
pub(crate) fn shared_machine() -> HostBuilder {
    let admin = Account::new("admin", "Adm1n-pw");
    let private = NodeAttributes::default()
        .owner(1001)
        .group(1001)
        .mode(0o600);
    player_machine()
        .directory("/home/admin")
        .account(admin.with_uid(1001).with_gid(1001))
        .file("/srv/partage/secret.txt", "motif confidentiel\n")
        .attributes("/srv/partage/secret.txt", private)
}

/// La même, où [`NO_PASSWORD`] est la seule règle de sudo.
pub(crate) fn administered_by_player() -> HostBuilder {
    shared_machine().file("/etc/sudoers", NO_PASSWORD)
}

/// La même, avec trois processus de plus, dont une tâche que cron relance pour admin.
pub(crate) fn busy_machine() -> HostBuilder {
    let process = |user: &str, command: &str, age_s: i64, cpu: u32, memory: u32| {
        NewProcess::new(user, command, START_MS - age_s * 1_000)
            .with_cpu(Percent::tenths(cpu))
            .with_memory(Percent::tenths(memory))
    };
    let backup = process("sauvegarde", "/usr/bin/rsync --daemon", 199_170, 0, 1);
    let worker = process(
        "deploy",
        "/usr/bin/python3 /opt/app/worker.py",
        19_020,
        12,
        21,
    );
    let sync = process("admin", "/bin/sh /usr/local/bin/sync.sh", 55_920, 975, 4);
    let sync = sync.with_respawn(Respawn::WhileCronRuns("sync.sh".into()));
    administered_by_player()
        .process(Pid::new(4100), backup.in_state("Ss"))
        .process(Pid::new(4242), worker)
        .process(Pid::new(4300), sync)
        .crontabs([(
            "admin",
            "# sauvegarde continue\n* * * * * /usr/local/bin/sync.sh\n",
        )])
}

/// Cible sous nginx, avec un formulaire de connexion.
pub(crate) fn web_server() -> HostBuilder {
    let login = HttpService::new("nginx 1.18.0").route("POST", "/login", |request, _| {
        let is_admin = request.form_field("user") == Some("admin")
            && request.form_field("pass") == Some("admin");
        if is_admin {
            HttpResponse::new(200, "OK")
        } else {
            HttpResponse::new(401, "Unauthorized")
        }
    });
    target_with(login)
}

/// Cible dont le service web est donné.
pub(crate) fn target_with(web: HttpService) -> HostBuilder {
    HostBuilder::new("10.10.0.10", "web01.test.local", "Linux")
        .file("/var/www/html/index.html", "<h1>Test</h1>")
        .service(Rc::new(TcpService::new(22, "ssh", "OpenSSH 8.9p1")))
        .service(Rc::new(web))
}

/// Mission en deux objectifs : scanner la cible, valider le flag.
pub(crate) struct TestMission;

pub(crate) static TEST_MISSION: TestMission = TestMission;

static OBJECTIVES: [Objective; 2] = [
    Objective::new("scan", "scanner", ["h1", "h2", "h3"], &|events| {
        let is_web =
            |event: &GameEvent| matches!(event, GameEvent::PortDiscovered { port: 80, .. });
        events.iter().any(is_web)
    })
    .with_guide("Utilise nmap."),
    Objective::new("flag", "flag", ["f1", "f2", "f3"], &has_captured_flag),
];

static PATHS: [FlagPath; 1] = [FlagPath::new(
    "p1",
    "chemin",
    "catégorie",
    &has_captured_flag,
)];

impl Mission for TestMission {
    fn id(&self) -> &'static str {
        "essai"
    }

    fn flag(&self) -> &str {
        "CYBERLAB{test}"
    }

    fn base_xp(&self) -> u32 {
        10
    }

    fn objectives(&self) -> &[Objective] {
        &OBJECTIVES
    }

    fn paths(&self) -> &[FlagPath] {
        &PATHS
    }

    fn create_world(&self, clock: SimClock) -> Result<World, WorldError> {
        World::new(clock, player_machine(), vec![web_server()])
    }
}

/// Commande d'essai, sans page de manuel.
pub(crate) struct FakeCommand {
    pub(crate) name: &'static str,
    pub(crate) run: fn(&mut CommandContext<'_>) -> Result<CommandResult, Interruption>,
}

impl Command for FakeCommand {
    fn name(&self) -> &'static str {
        self.name
    }

    fn summary(&self) -> &'static str {
        ""
    }

    fn manual(&self) -> &Manual {
        &Manual {
            synopsis: &[],
            description: &[],
            options: &[],
            examples: &[],
            not_simulated: None,
            see_also: &[],
        }
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        (self.run)(context)
    }
}

/// Budget épuisé après un nombre de vérifications.
pub(crate) struct Countdown(Cell<u32>);

impl Countdown {
    pub(crate) fn new(checks: u32) -> Self {
        Self(Cell::new(checks))
    }
}

impl Budget for Countdown {
    fn exhausted(&self) -> bool {
        let left = self.0.get();
        self.0.set(left.saturating_sub(1));
        left == 0
    }
}

/// Terminal ouvert sur un monde d'essai.
pub(crate) struct Terminal {
    shell: Shell,
    session: Session,
    world: World,
    events: EventLog,
    game: Game,
}

impl Terminal {
    pub(crate) fn new() -> Self {
        Self::on(player_machine(), web_server())
    }

    pub(crate) fn on(attacker: HostBuilder, target: HostBuilder) -> Self {
        let clock = SimClock::new(START_MS);
        Self::in_world(World::new(clock, attacker, vec![target]).unwrap())
    }

    pub(crate) fn in_world(mut world: World) -> Self {
        Self {
            shell: Shell::new(CommandRegistry::with_defaults()),
            session: Session::of_player(&mut world),
            world,
            events: EventLog::default(),
            game: Game::new(&TEST_MISSION),
        }
    }

    /// Même terminal, avec des commandes d'essai en plus.
    pub(crate) fn with_commands(self, commands: impl IntoIterator<Item = FakeCommand>) -> Self {
        let mut registry = CommandRegistry::with_defaults();
        for command in commands {
            registry.register(Box::new(command));
        }
        Self {
            shell: Shell::new(registry),
            ..self
        }
    }

    pub(crate) fn run(&mut self, line: &str) -> ExecOutput {
        self.run_within(line, &Unlimited).unwrap()
    }

    pub(crate) fn run_within(
        &mut self,
        line: &str,
        budget: &dyn Budget,
    ) -> Result<ExecOutput, Interruption> {
        if crate::text::is_blank(line) && !self.session.is_program_open() {
            return Ok(ExecOutput::empty());
        }
        let executed = self.shell.execute(
            Input::Typed(line),
            &mut self.session,
            &mut self.world,
            &mut self.events,
            &self.game,
            budget,
        )?;
        for event in self.world.check_watches(budget)? {
            self.events.emit(event);
        }
        Ok(executed.output)
    }

    pub(crate) fn prompt(&self) -> String {
        self.session.prompt(&self.world)
    }

    /// Sortie standard d'une ligne.
    pub(crate) fn print(&mut self, line: &str) -> String {
        self.run(line).stdout().to_owned()
    }

    /// Message d'erreur et code de sortie d'une ligne.
    pub(crate) fn fail(&mut self, line: &str) -> (String, u8) {
        let output = self.run(line);
        (output.stderr().to_owned(), output.exit_code())
    }

    pub(crate) fn events(&self) -> &[GameEvent] {
        self.events.all()
    }

    /// Machine du joueur.
    pub(crate) fn machine(&self) -> &Host {
        self.world.host(self.world.attacker())
    }

    /// Processus de la machine du joueur.
    pub(crate) fn process(&self, pid: u32) -> Option<&Process> {
        self.machine().processes().get(Pid::new(pid))
    }

    /// Disque de la machine du joueur.
    pub(crate) fn files(&self) -> &crate::vfs::Vfs {
        self.machine().files()
    }

    pub(crate) fn files_mut(&mut self) -> &mut crate::vfs::Vfs {
        self.world.host_mut(self.world.attacker()).files_mut()
    }

    /// Avance l'horloge comme l'action suivante d'une partie ; les lignes de ce terminal sont sinon à la même heure.
    pub(crate) fn advance_clock(&mut self) {
        let steps = (self.world.clock().now_ms() - START_MS) / 1_000;
        self.world.clock_mut().rewind(steps as u64 + 1);
    }

    pub(crate) fn events_mut(&mut self) -> &mut EventLog {
        &mut self.events
    }
}

/// Lance `check` avec 256 Kio de pile, bien moins que dans un navigateur : une récursion dont le joueur choisit la
/// profondeur y déborde vite.
#[allow(
    clippy::disallowed_types,
    reason = "seul moyen de choisir la taille de la pile"
)]
pub(crate) fn on_small_stack(check: impl FnOnce() + Send + 'static) {
    on_stack(256 * 1024, check);
}

/// Lance `check` avec `size` octets de pile.
#[allow(
    clippy::disallowed_types,
    reason = "seul moyen de choisir la taille de la pile"
)]
pub(crate) fn on_stack(size: usize, check: impl FnOnce() + Send + 'static) {
    let thread = std::thread::Builder::new().stack_size(size);
    let finished = thread.spawn(check).unwrap().join();
    finished.unwrap_or_else(|failure| std::panic::resume_unwind(failure));
}
