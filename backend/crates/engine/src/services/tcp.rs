use std::collections::BTreeMap;
use std::rc::Rc;

use super::http::parse_form;
use crate::events::{EventLog, GameEvent};
use crate::world::{HostId, HttpRequest, HttpResponse, Service, ServiceContext, World, is_ipv4};

const FORM_TYPE: &str = "application/x-www-form-urlencoded";

/// Service dont seuls le port et la version comptent : il ne répond à aucune requête (SSH, vu par `nmap`).
pub struct TcpService {
    port: u16,
    name: String,
    version: String,
}

impl TcpService {
    pub fn new(port: u16, name: impl Into<String>, version: impl Into<String>) -> Self {
        Self {
            port,
            name: name.into(),
            version: version.into(),
        }
    }
}

impl Service for TcpService {
    fn port(&self) -> u16 {
        self.port
    }

    fn name(&self) -> &str {
        &self.name
    }

    fn version(&self) -> &str {
        &self.version
    }
}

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

    /// Envoie une requête HTTP et note l'échange ; `None` si le service ne parle pas HTTP.
    pub fn send_http(
        &self,
        request: HttpRequest,
        world: &mut World,
        events: &mut EventLog,
    ) -> Option<HttpResponse> {
        let form = submitted_form(&request);
        let request = request.with_form(form);
        let mut context = ServiceContext::new(world, events, self.host);
        let response = self.service.handle_http(&request, &mut context)?;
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

/// Champs du corps d'une requête, s'il est annoncé comme un formulaire.
fn submitted_form(request: &HttpRequest) -> BTreeMap<String, String> {
    let content_type = request.headers().get("Content-Type").unwrap_or_default();
    if content_type.to_ascii_lowercase().starts_with(FORM_TYPE) {
        parse_form(request.body())
    } else {
        BTreeMap::new()
    }
}
