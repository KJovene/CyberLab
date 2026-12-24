use super::GameEvent;
use crate::text::compare;

/// Événements ordinaires gardés par partie, au plus.
pub(super) const MAX_EVENTS: u32 = 200_000;
/// Événements `command_run` gardés par partie, au plus : aucune mission ne s'en sert.
pub(super) const MAX_COMMAND_RUN_EVENTS: u32 = 10_000;

/// Refus d'une ligne une fois le journal plein.
pub const FULL_LOG_MESSAGE: &str =
    "(CyberLab) trop d'événements dans cette partie : recommence la mission";

/// Journal des événements d'une partie, à la mémoire bornée.
///
/// Un événement identique au précédent n'est pas ajouté (les `command_run` intercalés ne comptent pas), ni
/// aucun événement ordinaire au-delà des plafonds. `flag_submitted` et `hint_used`, dont dépendent la capture
/// et le score, sont toujours gardés : le nombre d'actions journalisées les borne déjà.
#[derive(Debug, Default)]
pub struct EventLog {
    events: Vec<GameEvent>,
    ordinary: u32,
    command_runs: u32,
    /// Position du dernier événement gardé autre que `command_run`.
    last_fact: Option<usize>,
}

/// Repère pris dans le journal des événements.
#[derive(Debug)]
pub(crate) struct EventMark {
    length: usize,
    ordinary: u32,
    command_runs: u32,
    last_fact: Option<usize>,
}

impl EventLog {
    pub(crate) fn mark(&self) -> EventMark {
        EventMark {
            length: self.events.len(),
            ordinary: self.ordinary,
            command_runs: self.command_runs,
            last_fact: self.last_fact,
        }
    }

    /// Oublie tout ce qui a été noté depuis ce repère.
    pub(crate) fn go_back(&mut self, mark: EventMark) {
        self.events.truncate(mark.length);
        self.ordinary = mark.ordinary;
        self.command_runs = mark.command_runs;
        self.last_fact = mark.last_fact;
    }

    pub fn emit(&mut self, event: GameEvent) {
        if !is_protected(&event) && !self.admit(&event) {
            return;
        }
        if !is_command_run(&event) {
            self.last_fact = Some(self.events.len());
        }
        self.events.push(event);
    }

    /// Événements gardés, du plus ancien au plus récent.
    pub fn all(&self) -> &[GameEvent] {
        &self.events
    }

    /// Le plafond est atteint : les événements ordinaires suivants seront ignorés.
    pub fn is_full(&self) -> bool {
        self.ordinary >= MAX_EVENTS
    }

    /// Compte un événement ordinaire, sauf s'il se répète ou dépasse un plafond.
    fn admit(&mut self, event: &GameEvent) -> bool {
        let previous = self.previous_of(event);
        if self.is_full() || previous.is_some_and(|previous| is_same(previous, event)) {
            return false;
        }
        if is_command_run(event) {
            if self.command_runs >= MAX_COMMAND_RUN_EVENTS {
                return false;
            }
            self.command_runs += 1;
        }
        self.ordinary += 1;
        true
    }

    /// Événement auquel `event` est comparé pour écarter les répétitions.
    fn previous_of(&self, event: &GameEvent) -> Option<&GameEvent> {
        if is_command_run(event) {
            self.events.last()
        } else {
            self.last_fact
                .and_then(|position| self.events.get(position))
        }
    }
}

/// Égalité de deux événements. Une adresse et une méthode, sans limite de longueur, se comparent par groupes d'octets.
fn is_same(previous: &GameEvent, event: &GameEvent) -> bool {
    match (previous, event) {
        (
            GameEvent::HttpRequest {
                host,
                port,
                method,
                path,
                status,
            },
            GameEvent::HttpRequest {
                host: other_host,
                port: other_port,
                method: other_method,
                path: other_path,
                status: other_status,
            },
        ) => {
            (host, port, status) == (other_host, other_port, other_status)
                && compare(method, other_method).is_eq()
                && compare(path, other_path).is_eq()
        }
        _ => previous == event,
    }
}

fn is_command_run(event: &GameEvent) -> bool {
    matches!(event, GameEvent::CommandRun { .. })
}

fn is_protected(event: &GameEvent) -> bool {
    matches!(
        event,
        GameEvent::FlagSubmitted { .. } | GameEvent::HintUsed { .. }
    )
}
