use crate::world::Service;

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
