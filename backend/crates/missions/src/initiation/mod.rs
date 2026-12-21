//! « Premier contact » : un compte de test oublié dans un commentaire de la page d'accueil.

mod content;
#[cfg(test)]
mod tests;
mod world;

use cyberlab_engine::clock::SimClock;
use cyberlab_engine::events::GameEvent;
use cyberlab_engine::game::{FlagPath, Mission, Objective};
use cyberlab_engine::world::{World, WorldError};

use crate::catalogue::{Format, Level, MissionCard, Tag, Topic};

const PLAYER_IP: &str = "10.10.0.2";
const TARGET_IP: &str = "10.10.0.10";
const FLAG: &str = "CYBERLAB{premier_contact_reussi}";
const LEAKED_USER: &str = "webadmin";

pub(crate) static MISSION: Initiation = Initiation;

pub(crate) const CARD: MissionCard = MissionCard {
    title: content::TITLE,
    topic: Topic::DISCOVERY,
    level: Level::BEGINNER,
    format: Format::SCENARIO,
    tags: &[
        Tag::RECONNAISSANCE,
        Tag::HTTP,
        Tag::INFORMATION_LEAK,
        Tag::WEAK_CREDENTIALS,
        Tag::HARDENING,
        Tag::NMAP,
        Tag::CURL,
    ],
    summary: content::SUMMARY,
    briefing: include_str!("files/briefing.txt"),
    scope: &[TARGET_IP],
};

static OBJECTIVES: [Objective; 5] = [
    Objective::new(
        "lire-ordre",
        content::READ_ORDER_LABEL,
        content::READ_ORDER_HINTS,
        has_read_order,
    )
    .with_guide(content::READ_ORDER_GUIDE),
    Objective::new(
        "scanner",
        content::SCAN_LABEL,
        content::SCAN_HINTS,
        has_found_web_server,
    )
    .with_guide(content::SCAN_GUIDE),
    Objective::new(
        "visiter",
        content::VISIT_LABEL,
        content::VISIT_HINTS,
        has_visited_home_page,
    )
    .with_guide(content::VISIT_GUIDE),
    Objective::new(
        "connexion",
        content::LOG_IN_LABEL,
        content::LOG_IN_HINTS,
        has_logged_in,
    )
    .with_guide(content::LOG_IN_GUIDE),
    Objective::new(
        "flag",
        content::FLAG_LABEL,
        content::FLAG_HINTS,
        has_captured_flag,
    )
    .with_guide(content::FLAG_GUIDE),
];

static PATHS: [FlagPath; 1] = [FlagPath::new(
    "commentaire-html",
    content::PATH_LABEL,
    content::PATH_CATEGORY,
    has_used_leaked_account,
)];

pub(crate) struct Initiation;

impl Mission for Initiation {
    fn id(&self) -> &'static str {
        "initiation"
    }

    fn flag(&self) -> &str {
        FLAG
    }

    fn base_xp(&self) -> u32 {
        100
    }

    fn objectives(&self) -> &[Objective] {
        &OBJECTIVES
    }

    fn paths(&self) -> &[FlagPath] {
        &PATHS
    }

    fn create_world(&self, clock: SimClock) -> Result<World, WorldError> {
        world::create(clock)
    }
}

fn has_read_order(events: &[GameEvent]) -> bool {
    events.iter().any(|event| {
        matches!(event, GameEvent::FileRead { host, path }
            if host == PLAYER_IP && path == world::ORDER_PATH)
    })
}

fn has_found_web_server(events: &[GameEvent]) -> bool {
    events.iter().any(
        |event| matches!(event, GameEvent::PortDiscovered { host, port: 80 } if host == TARGET_IP),
    )
}

fn has_visited_home_page(events: &[GameEvent]) -> bool {
    events.iter().any(|event| {
        matches!(event, GameEvent::HttpRequest { host, path, status: 200, .. }
            if host == TARGET_IP && (path == "/" || path == "/index.html"))
    })
}

fn has_logged_in(events: &[GameEvent]) -> bool {
    events
        .iter()
        .any(|event| matches!(event, GameEvent::LoginSuccess { host, .. } if host == TARGET_IP))
}

fn has_captured_flag(events: &[GameEvent]) -> bool {
    events.contains(&GameEvent::FlagSubmitted { correct: true })
}

fn has_used_leaked_account(events: &[GameEvent]) -> bool {
    events
        .iter()
        .any(|event| matches!(event, GameEvent::LoginSuccess { user, .. } if user == LEAKED_USER))
}
