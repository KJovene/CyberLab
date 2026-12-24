use super::{Host, HostId, HttpRequest, HttpResponse, World};
use crate::events::{EventLog, GameEvent};

/// Programme d'une machine qui écoute sur un port TCP.
pub trait Service {
    fn port(&self) -> u16;

    /// Nom du protocole, tel qu'affiché par `nmap` (`http`, `ssh`).
    fn name(&self) -> &str;

    /// Logiciel et version, tels qu'affichés par `nmap -sV`.
    fn version(&self) -> &str;

    /// Répond à une requête HTTP ; `None` si le service ne parle pas HTTP.
    fn handle_http(
        &self,
        _request: &HttpRequest,
        _context: &mut ServiceContext<'_>,
    ) -> Option<HttpResponse> {
        None
    }
}

/// Ce qu'un service voit et modifie pendant qu'il répond : son monde et le journal des événements.
pub struct ServiceContext<'a> {
    world: &'a mut World,
    events: &'a mut EventLog,
    host: HostId,
    work: u64,
}

impl<'a> ServiceContext<'a> {
    /// `host` : machine qui héberge le service.
    pub fn new(world: &'a mut World, events: &'a mut EventLog, host: HostId) -> Self {
        Self {
            world,
            events,
            host,
            work: 0,
        }
    }

    /// Note un travail fait sur un texte choisi par le joueur, en caractères : la ligne le compte ensuite.
    pub(crate) fn note_work(&mut self, characters: u64) {
        self.work += characters;
    }

    pub(crate) fn work(&self) -> u64 {
        self.work
    }

    /// Machine qui héberge le service.
    pub fn host(&self) -> &Host {
        self.world.host(self.host)
    }

    /// Heure simulée, en millisecondes depuis 1970 (UTC).
    pub fn now_ms(&self) -> i64 {
        self.world.clock().now_ms()
    }

    pub fn emit(&mut self, event: GameEvent) {
        self.events.emit(event);
    }
}
