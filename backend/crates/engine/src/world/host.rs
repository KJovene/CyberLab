use std::collections::BTreeSet;
use std::fmt;
use std::rc::Rc;

use super::accounts::{Account, UserDatabase};
use super::disk_setup::DiskSetup;
use super::{Service, WorldError};
use crate::vfs::{Credentials, Vfs};

/// Désigne une machine de son monde.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostId(pub(super) u32);

/// Machine du monde simulé, prête à jouer.
pub struct Host {
    ip: String,
    hostname: String,
    os: String,
    is_up: bool,
    files: Vfs,
    services: Vec<Rc<dyn Service>>,
}

impl Host {
    pub fn ip(&self) -> &str {
        &self.ip
    }

    pub fn hostname(&self) -> &str {
        &self.hostname
    }

    pub fn os(&self) -> &str {
        &self.os
    }

    pub fn is_up(&self) -> bool {
        self.is_up
    }

    pub fn files(&self) -> &Vfs {
        &self.files
    }

    pub fn services(&self) -> &[Rc<dyn Service>] {
        &self.services
    }

    /// Service qui écoute sur `port`. Clone le `Rc` pour l'appeler pendant que le monde est modifiable.
    pub fn service_on(&self, port: u16) -> Option<&Rc<dyn Service>> {
        self.services.iter().find(|service| service.port() == port)
    }

    /// Contenu d'un fichier lu par le système (droits de root) ; `None` s'il est absent ou illisible.
    pub fn read_text(&self, path: &str) -> Option<&str> {
        self.files.read(path, &Credentials::root()).ok()
    }

    /// Identité d'un utilisateur, telle que la décrivent `/etc/passwd` et `/etc/group`.
    pub fn credentials_of(&self, user: &str) -> Option<Credentials> {
        UserDatabase::read_from(&self.files).credentials_of(user)
    }
}

impl fmt::Debug for Host {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "Host({}, {})", self.hostname, self.ip)
    }
}

/// Description d'une machine par une mission ; [`World::new`](super::World::new) la construit et ajoute les
/// fichiers que tout système Linux possède.
pub struct HostBuilder {
    ip: String,
    hostname: String,
    os: String,
    is_up: bool,
    directories: Vec<String>,
    files: Vec<(String, String)>,
    services: Vec<Rc<dyn Service>>,
    accounts: Vec<Account>,
}

impl HostBuilder {
    pub fn new(ip: impl Into<String>, hostname: impl Into<String>, os: impl Into<String>) -> Self {
        Self {
            ip: ip.into(),
            hostname: hostname.into(),
            os: os.into(),
            is_up: true,
            directories: Vec::new(),
            files: Vec::new(),
            services: Vec::new(),
            accounts: Vec::new(),
        }
    }

    /// La machine ne répond pas sur le réseau.
    pub fn powered_off(mut self) -> Self {
        self.is_up = false;
        self
    }

    /// Dossier créé même s'il reste vide, avant les fichiers.
    pub fn directory(mut self, path: impl Into<String>) -> Self {
        self.directories.push(path.into());
        self
    }

    /// Fichier créé avec les dossiers qui y mènent.
    pub fn file(mut self, path: impl Into<String>, content: impl Into<String>) -> Self {
        self.files.push((path.into(), content.into()));
        self
    }

    pub fn service(mut self, service: Rc<dyn Service>) -> Self {
        self.services.push(service);
        self
    }

    pub(super) fn account(mut self, account: Account) -> Self {
        self.accounts.push(account);
        self
    }

    pub(super) fn build(self, created_at_ms: i64) -> Result<Host, WorldError> {
        self.check_ports()?;
        let mut disk = DiskSetup::new(&self.hostname, created_at_ms);
        for path in &self.directories {
            disk.add_directory(path)?;
        }
        for (path, content) in &self.files {
            disk.add_file(path, content)?;
        }
        Ok(Host {
            files: disk.finish(&self.accounts)?,
            ip: self.ip,
            hostname: self.hostname,
            os: self.os,
            is_up: self.is_up,
            services: self.services,
        })
    }

    /// Un port n'appartient qu'à un service.
    fn check_ports(&self) -> Result<(), WorldError> {
        let mut ports = BTreeSet::new();
        for service in &self.services {
            let port = service.port();
            if !ports.insert(port) {
                let hostname = self.hostname.clone();
                return Err(WorldError::DuplicatePort { hostname, port });
            }
        }
        Ok(())
    }
}
