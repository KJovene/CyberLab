//! Mission « essai » et son monde, lus dans `backend/corpus/monde-essai.json` : ils servent au corpus, à la
//! comparaison aléatoire et au module de test du navigateur, jamais au jeu.

pub mod disks;
pub mod nodes;
mod ordered;
mod services;
pub mod short_form;
mod spec;

pub use services::ServiceSpec;

use std::sync::LazyLock;

use cyberlab_engine::clock::SimClock;
use cyberlab_engine::events::GameEvent;
use cyberlab_engine::mission::{Condition, FlagPath, Mission, Objective};
use cyberlab_engine::world::{
    Account, FileWatch, HostBuilder, NewProcess, NodeAttributes, Percent, Pid, Respawn, World,
    WorldError,
};
use serde_json::{Map, Value};
use spec::{
    AccountSpec, AttributesSpec, EventSpec, HostSpec, ProcessSpec, RespawnSpec, TrialSpec,
    WatchSpec,
};

const DESCRIPTION: &str = include_str!("../../../../corpus/monde-essai.json");

static TRIAL: LazyLock<Result<TrialMission, String>> = LazyLock::new(TrialMission::read);

/// La mission d'essai ; l'erreur dit pourquoi sa description est illisible.
pub fn trial_mission() -> Result<&'static dyn Mission, &'static str> {
    match &*TRIAL {
        Ok(mission) => Ok(mission),
        Err(error) => Err(error),
    }
}

/// Mission construite une fois d'après sa description, qui vit autant que le programme.
pub struct TrialMission {
    spec: &'static TrialSpec,
    player: &'static HostSpec,
    others: &'static [HostSpec],
    objectives: Vec<Objective>,
    paths: Vec<FlagPath>,
}

impl TrialMission {
    fn read() -> Result<Self, String> {
        let spec: TrialSpec = serde_json::from_str(DESCRIPTION).map_err(|e| e.to_string())?;
        let spec: &'static TrialSpec = Box::leak(Box::new(spec));
        let (player, others) = spec.hosts.split_first().ok_or("aucune machine")?;
        let objectives = spec.mission.objectives.iter().map(|objective| {
            let [first, second, third] = &objective.hints;
            let hints = [first.as_str(), second.as_str(), third.as_str()];
            let done = condition(&objective.done);
            Objective::new(&objective.id, &objective.label, hints, done)
        });
        let paths = spec.mission.paths.iter().map(|path| {
            let achieved = condition(&path.achieved);
            FlagPath::new(&path.id, &path.label, &path.category, achieved)
        });
        Ok(Self {
            spec,
            player,
            others,
            objectives: objectives.collect(),
            paths: paths.collect(),
        })
    }
}

/// Vrai si le journal contient un événement qui a au moins les champs attendus.
fn condition(expected: &'static EventSpec) -> Condition {
    Box::leak(Box::new(move |events: &[GameEvent]| {
        events.iter().any(|event| has_fields(event, &expected.0))
    }))
}

fn has_fields(event: &GameEvent, expected: &Map<String, Value>) -> bool {
    let Ok(Value::Object(fields)) = serde_json::to_value(event) else {
        return false;
    };
    expected
        .iter()
        .all(|(name, value)| fields.get(name) == Some(value))
}

impl Mission for TrialMission {
    fn id(&self) -> &'static str {
        &self.spec.mission.id
    }

    fn flag(&self) -> &str {
        &self.spec.mission.flag
    }

    fn base_xp(&self) -> u32 {
        self.spec.mission.xp
    }

    fn objectives(&self) -> &[Objective] {
        &self.objectives
    }

    fn paths(&self) -> &[FlagPath] {
        &self.paths
    }

    fn create_world(&self, clock: SimClock) -> Result<World, WorldError> {
        let now_ms = clock.now_ms();
        let others = self.others.iter().map(|spec| host(spec, now_ms)).collect();
        World::new(clock, host(self.player, now_ms), others)
    }
}

/// Machine décrite, dans l'ordre de construction du README : dossiers, fichiers, liens, puis attributs. `now_ms` : début
/// de la partie.
fn host(spec: &'static HostSpec, now_ms: i64) -> HostBuilder {
    let mut host = HostBuilder::new(&spec.ip, &spec.hostname, &spec.os);
    if !spec.up {
        host = host.powered_off();
    }
    for account in &spec.accounts {
        host = host.account(account_of(account));
    }
    for directory in &spec.directories {
        host = host.directory(directory);
    }
    for (path, text) in &spec.files.0 {
        host = host.file(path, text.text());
    }
    for (path, target) in &spec.links.0 {
        host = host.link(path, target);
    }
    for (path, attributes) in &spec.attributes.0 {
        host = host.attributes(path, attributes_of(attributes));
    }
    let crontabs = spec.cron.0.iter();
    host = host.crontabs(crontabs.map(|(user, text)| (user.as_str(), text.text())));
    for process in &spec.processes {
        host = host.process(Pid::new(process.pid), process_of(process, now_ms));
    }
    for watch in &spec.watches {
        host = host.watch(watch_of(watch));
    }
    for service in &spec.services {
        host = host.service(service.build());
    }
    host
}

fn watch_of(spec: &'static WatchSpec) -> FileWatch {
    let test = |content: &str| spec.test.accepts(content);
    let mut watch = FileWatch::new(&spec.path, &spec.check, test);
    if spec.absent {
        watch = watch.or_absent();
    }
    if let Some(check) = &spec.script {
        watch = watch.with_script_check(check);
    }
    watch
}

fn process_of(spec: &ProcessSpec, now_ms: i64) -> NewProcess {
    let started_at_ms = now_ms - spec.started_seconds_ago * 1000;
    let tenths = |percent: f64| Percent::tenths((percent * 10.0).round() as u32);
    let mut process = NewProcess::new(&spec.user, &spec.command, started_at_ms)
        .child_of(Pid::new(spec.ppid))
        .with_cpu(tenths(spec.cpu))
        .with_memory(tenths(spec.mem));
    if let (Some(virtual_kb), Some(resident_kb)) = (spec.vsz, spec.rss) {
        process = process.with_sizes(virtual_kb, resident_kb);
    }
    if let Some(state) = &spec.stat {
        process = process.in_state(state);
    }
    if let Some(terminal) = &spec.tty {
        process = process.on_terminal(terminal);
    }
    if let Some(origin) = &spec.from {
        process = process.from_address(origin);
    }
    if let Some(unit) = &spec.service {
        process = process.of_service(unit);
    }
    match &spec.respawn {
        Some(RespawnSpec::Always(true)) => process = process.with_respawn(Respawn::Always),
        Some(RespawnSpec::Cron { cron }) => {
            process = process.with_respawn(Respawn::WhileCronRuns(cron.clone()));
        }
        _ => {}
    }
    if spec.kernel {
        process = process.as_kernel_thread();
    }
    process
}

fn account_of(spec: &AccountSpec) -> Account {
    let mut account = Account::new(&spec.user, &spec.password).with_groups(&spec.groups);
    if let Some(uid) = spec.uid {
        account = account.with_uid(uid);
    }
    if let Some(gid) = spec.gid {
        account = account.with_gid(gid);
    }
    if let Some(home) = &spec.home {
        account = account.with_home(home);
    }
    if let Some(shell) = &spec.shell {
        account = account.with_shell(shell);
    }
    account
}

fn attributes_of(spec: &AttributesSpec) -> NodeAttributes {
    let mut attributes = NodeAttributes::default();
    if let Some(owner) = spec.owner {
        attributes = attributes.owner(owner);
    }
    if let Some(group) = spec.group {
        attributes = attributes.group(group);
    }
    if let Some(mode) = spec
        .mode
        .as_deref()
        .and_then(|m| u32::from_str_radix(m, 8).ok())
    {
        attributes = attributes.mode(mode);
    }
    if let Some(seconds) = spec.modified_seconds_ago {
        attributes = attributes.modified_ago(seconds);
    }
    attributes
}
