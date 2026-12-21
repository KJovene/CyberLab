//! Comparaison aléatoire des deux moteurs, lancée par `npm run corpus:fuzz` (voir `backend/corpus/README.md`).
//!
//! Lit un fichier écrit par `tools/corpus/fuzz/main.ts` : la description du monde d'essai sur la première ligne,
//! puis une partie par ligne. Le champ `kind` d'une ligne dit sa sorte ; il est absent d'une partie de l'étape 1.

// Outil de vérification : lit un fichier et s'arrête à la première erreur de lecture.
#![allow(clippy::disallowed_methods, clippy::expect_used)]

#[path = "../tests/file_suites/mod.rs"]
mod file_suites;
#[path = "../tests/json_difference/mod.rs"]
mod json_difference;
#[path = "../tests/replay/mod.rs"]
mod replay;
#[path = "../tests/short_form/mod.rs"]
mod short_form;

use std::collections::BTreeMap;
use std::process::ExitCode;
use std::rc::Rc;
use std::{env, fs};

use cyberlab_engine::clock::SimClock;
use cyberlab_engine::mission::{FlagPath, Mission, Objective};
use cyberlab_engine::services::TcpService;
use cyberlab_engine::services::http::HttpService;
use cyberlab_engine::world::{
    HostBuilder, HttpRequest, HttpResponse, ServiceContext, World, WorldError,
};
use file_suites::FileSuite;
use replay::{Recording, Verdict};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::json;

const APACHE_CONFIG_PATH: &str = "/etc/apache2/a.conf";
/// Différences montrées en entier.
const SHOWN_DIFFERENCES: usize = 10;

/// Sorte d'une ligne.
#[derive(Deserialize)]
struct Kind {
    kind: Option<String>,
}

/// Partie à comparer.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FuzzRun {
    started_at_ms: i64,
    trial_world: bool,
    apache_config: Option<String>,
    #[serde(flatten)]
    recording: Recording,
}

#[derive(Deserialize)]
struct WorldSpec {
    /// Celle du joueur d'abord.
    hosts: Vec<HostSpec>,
}

#[derive(Deserialize)]
struct HostSpec {
    ip: String,
    hostname: String,
    os: String,
    up: bool,
    directories: Vec<String>,
    files: BTreeMap<String, String>,
    services: Vec<ServiceSpec>,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum ServiceSpec {
    Tcp {
        port: u16,
        name: String,
        version: String,
    },
    Http {
        port: u16,
        version: String,
        apache_config: Vec<String>,
        routes: Vec<RouteSpec>,
    },
}

#[derive(Deserialize)]
struct RouteSpec {
    method: String,
    path: String,
    #[serde(flatten)]
    answer: Answer,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Answer {
    Fixed {
        status: u16,
        headers: Vec<(String, String)>,
        body: String,
    },
    /// Renvoie ce que le service a compris de la requête.
    Echo,
}

/// « Premier contact » dans le monde d'essai.
struct TrialMission {
    world: &'static WorldSpec,
    apache_config: Option<String>,
}

impl Mission for TrialMission {
    fn id(&self) -> &'static str {
        "essai"
    }

    fn flag(&self) -> &str {
        first_mission().flag()
    }

    fn base_xp(&self) -> u32 {
        first_mission().base_xp()
    }

    fn objectives(&self) -> &[Objective] {
        first_mission().objectives()
    }

    fn paths(&self) -> &[FlagPath] {
        first_mission().paths()
    }

    fn create_world(&self, clock: SimClock) -> Result<World, WorldError> {
        let hosts = self.world.hosts.iter();
        let mut hosts = hosts.map(|host| host.build(self.apache_config.as_deref()));
        let player = hosts.next().expect("machine du joueur");
        World::new(clock, player, hosts.collect())
    }
}

impl HostSpec {
    fn build(&'static self, apache_config: Option<&str>) -> HostBuilder {
        let mut host = HostBuilder::new(&self.ip, &self.hostname, &self.os);
        for path in &self.directories {
            host = host.directory(path);
        }
        for (path, text) in &self.files {
            let replaced = apache_config.filter(|_| path == APACHE_CONFIG_PATH);
            host = host.file(path, replaced.unwrap_or(text));
        }
        for service in &self.services {
            host = match service {
                ServiceSpec::Tcp {
                    port,
                    name,
                    version,
                } => host.service(Rc::new(TcpService::new(*port, name, version))),
                ServiceSpec::Http {
                    port,
                    version,
                    apache_config,
                    routes,
                } => host.service(Rc::new(website(*port, version, apache_config, routes))),
            };
        }
        if self.up { host } else { host.powered_off() }
    }
}

fn website(
    port: u16,
    version: &str,
    apache_config: &[String],
    routes: &'static [RouteSpec],
) -> HttpService {
    let mut site = HttpService::new(version).on_port(port);
    for path in apache_config {
        site = site.apache_config(path);
    }
    for route in routes {
        site = match &route.answer {
            Answer::Echo => site.route(&route.method, &route.path, echo),
            Answer::Fixed {
                status,
                headers,
                body,
            } => site.route(&route.method, &route.path, move |_, _| {
                let response = HttpResponse::new(*status, body);
                headers.iter().fold(response, |response, (name, value)| {
                    response.with_header(name, value)
                })
            }),
        };
    }
    site
}

fn echo(request: &HttpRequest, _: &mut ServiceContext<'_>) -> HttpResponse {
    let seen = json!([
        request.method(),
        request.path(),
        request.query().iter().collect::<Vec<_>>(),
        request.form().iter().collect::<Vec<_>>(),
        request.body(),
        request.headers().get("Host"),
    ]);
    HttpResponse::new(200, format!("{seen}\n"))
}

/// Bilan de la comparaison.
#[derive(Default)]
struct Report {
    same: u32,
    /// Suites arrêtées à une différence de `DIVERGENCES.md`.
    accepted: u32,
    differences: Vec<String>,
    /// Pour chaque refus : son nombre et la ligne la plus courte qui le donne.
    refusals: BTreeMap<String, (u32, String)>,
}

impl Report {
    fn add_files(&mut self, verdict: file_suites::Verdict) {
        match verdict {
            file_suites::Verdict::Same => self.same += 1,
            file_suites::Verdict::AcceptedDifference => self.accepted += 1,
            file_suites::Verdict::Different(difference) => self.differences.push(difference),
        }
    }

    fn add(&mut self, verdict: Verdict) {
        match verdict {
            Verdict::Same => self.same += 1,
            Verdict::Different(difference) => self.differences.push(difference),
            Verdict::Refused { line, message } => {
                // Sans le chemin cité, qui change à chaque ligne.
                let (kind, _) = message.split_once(" (« ").unwrap_or((&message, ""));
                let entry = self.refusals.entry(kind.to_owned());
                let (count, shortest) = entry.or_insert_with(|| (0, line.clone()));
                *count += 1;
                if line.len() < shortest.len() {
                    *shortest = line;
                }
            }
        }
    }

    fn print(&self) {
        for (message, (count, line)) in &self.refusals {
            println!("{count:>6} × {message}   ex. {line}");
        }
        for difference in self.differences.iter().take(SHOWN_DIFFERENCES) {
            println!("\n{difference}");
        }
        let refused: u32 = self.refusals.values().map(|(count, _)| count).sum();
        println!(
            "\n{} parties identiques, {refused} arrêtées à une ligne pas encore portée, {} à une différence acceptée, \
             {} différentes.",
            self.same,
            self.accepted,
            self.differences.len()
        );
    }
}

fn first_mission() -> &'static dyn Mission {
    let missions = cyberlab_missions::registry();
    missions.get("initiation").expect("première mission")
}

fn parse<T: DeserializeOwned>(line: &str) -> T {
    serde_json::from_str(line).expect("ligne au format de tools/corpus/fuzz")
}

/// Rejoue une partie de l'étape 1, dans le monde d'essai ou dans celui de « Premier contact ».
fn compare_run(run: FuzzRun, world: &'static WorldSpec) -> Verdict {
    let mission: &'static dyn Mission = if run.trial_world {
        Box::leak(Box::new(TrialMission {
            world,
            apache_config: run.apache_config,
        }))
    } else {
        first_mission()
    };
    replay::compare(mission, run.started_at_ms, &run.recording)
}

fn main() -> ExitCode {
    let file = env::args().nth(1).expect("fichier des parties");
    let text = fs::read_to_string(file).expect("fichier lisible");
    let mut lines = text.lines();
    // Une mission vit aussi longtemps que le programme : la mémoire des missions d'essai n'est pas rendue.
    let world: &'static WorldSpec =
        Box::leak(Box::new(parse(lines.next().expect("monde d'essai"))));

    let mut report = Report::default();
    for line in lines {
        match parse::<Kind>(line).kind.as_deref() {
            None => report.add(compare_run(parse(line), world)),
            Some("fichiers") => {
                let suite: FileSuite = parse(line);
                report.add_files(file_suites::compare(&suite));
            }
            Some(other) => {
                eprintln!("Sorte de partie pas encore portée : « {other} ».");
                return ExitCode::FAILURE;
            }
        }
    }
    report.print();
    if report.differences.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
