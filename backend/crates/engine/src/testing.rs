//! Monde et mission d'essai, communs aux tests du moteur.

use std::rc::Rc;

use crate::clock::SimClock;
use crate::events::{EventLog, GameEvent};
use crate::game::{FlagPath, Game, Mission, Objective};
use crate::services::TcpService;
use crate::services::http::HttpService;
use crate::shell::{ExecOutput, Shell};
use crate::world::{Headers, HostBuilder, HttpResponse, World, WorldError};

/// 8 décembre 2026, 13 h 32 UTC.
pub(crate) const START_MS: i64 = 1_796_736_720_000;

/// Machine du joueur : `mission.txt` et `w.txt`, un fichier aux lignes et caractères particuliers.
pub(crate) fn player_machine() -> HostBuilder {
    HostBuilder::new("10.10.0.2", "kali", "Kali GNU/Linux")
        .file("/home/recrue/mission.txt", "Bienvenue")
        .file("/home/recrue/w.txt", "a\tb\r\n\n\n\nfin")
}

/// Cible sous nginx, avec un formulaire de connexion.
pub(crate) fn web_server() -> HostBuilder {
    let login = HttpService::new("nginx 1.18.0").route("POST", "/login", |request, _| {
        let is_admin = request.form_field("user") == Some("admin")
            && request.form_field("pass") == Some("admin");
        if is_admin {
            respond(200, "OK")
        } else {
            respond(401, "Unauthorized")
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

pub(crate) fn respond(status: u16, body: &str) -> HttpResponse {
    HttpResponse::new(status, Headers::default(), body)
}

/// Réponse avec un en-tête.
pub(crate) fn respond_with(status: u16, (name, value): (&str, &str), body: &str) -> HttpResponse {
    let mut headers = Headers::default();
    headers.set(name, value);
    HttpResponse::new(status, headers, body)
}

/// Mission en deux objectifs : scanner la cible, valider le flag.
pub(crate) struct TestMission;

pub(crate) static TEST_MISSION: TestMission = TestMission;

fn is_captured(events: &[GameEvent]) -> bool {
    events.contains(&GameEvent::FlagSubmitted { correct: true })
}

static OBJECTIVES: [Objective; 2] = [
    Objective::new("scan", "scanner", ["h1", "h2", "h3"], |events| {
        let is_web =
            |event: &GameEvent| matches!(event, GameEvent::PortDiscovered { port: 80, .. });
        events.iter().any(is_web)
    })
    .with_guide("Utilise nmap."),
    Objective::new("flag", "flag", ["f1", "f2", "f3"], is_captured),
];

static PATHS: [FlagPath; 1] = [FlagPath::new("p1", "chemin", "catégorie", is_captured)];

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

/// Terminal ouvert sur un monde d'essai.
pub(crate) struct Terminal {
    shell: Shell,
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
        let world = World::new(clock, attacker, vec![target]).unwrap();
        Self {
            shell: Shell::for_player(&world),
            world,
            events: EventLog::default(),
            game: Game::new(&TEST_MISSION),
        }
    }

    pub(crate) fn run(&mut self, line: &str) -> ExecOutput {
        self.shell
            .execute(line, &mut self.world, &mut self.events, &self.game)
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

    pub(crate) fn events_mut(&mut self) -> &mut EventLog {
        &mut self.events
    }
}
