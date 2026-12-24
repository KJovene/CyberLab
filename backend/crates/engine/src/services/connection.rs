use std::rc::Rc;

use crate::events::{EventLog, GameEvent};
use crate::world::{HostId, HttpRequest, HttpResponse, Service, ServiceContext, World, is_ipv4};

/// Raison pour laquelle une connexion échoue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectError {
    /// Nom inconnu.
    Unresolved,
    /// Adresse sans machine, ou machine éteinte.
    Unreachable,
    /// Port fermé.
    Refused,
}

/// Connexion ouverte vers un service d'une machine.
pub struct Connection {
    host: HostId,
    service: Rc<dyn Service>,
}

impl Connection {
    /// Se connecte depuis la machine `from`, que `localhost` désigne aussi.
    pub fn open(
        world: &World,
        target: &str,
        port: u16,
        from: HostId,
    ) -> Result<Self, ConnectError> {
        let host = world
            .resolve_host(target, Some(from))
            .ok_or(if is_ipv4(target) {
                ConnectError::Unreachable
            } else {
                ConnectError::Unresolved
            })?;
        if !world.host(host).is_up() {
            return Err(ConnectError::Unreachable);
        }
        let service = world.host(host).service_on(port);
        let service = Rc::clone(service.ok_or(ConnectError::Refused)?);
        Ok(Self { host, service })
    }

    /// Envoie une requête HTTP et note l'échange ; `None` si le service ne parle pas HTTP. Ajoute à `work` le travail du
    /// service, en caractères.
    pub fn send_http(
        &self,
        request: &HttpRequest,
        world: &mut World,
        events: &mut EventLog,
        work: &mut u64,
    ) -> Option<HttpResponse> {
        let mut context = ServiceContext::new(world, events, self.host);
        let response = self.service.handle_http(request, &mut context);
        *work += context.work();
        let response = response?;
        let exchange = GameEvent::HttpRequest {
            host: context.host().ip().to_owned(),
            port: self.service.port(),
            method: request.method().to_owned(),
            path: request.path().to_owned(),
            status: response.status(),
        };
        context.emit(exchange);
        Some(response)
    }
}
