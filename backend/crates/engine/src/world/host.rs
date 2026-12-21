use std::collections::BTreeSet;
use std::fmt;
use std::rc::Rc;

use super::disk_setup::DiskSetup;
use super::users::UserCache;
use super::{Account, NodeAttributes, Service, UserDatabase, WorldError};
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
    accounts: Vec<Account>,
    user_cache: UserCache,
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

    pub fn files_mut(&mut self) -> &mut Vfs {
        &mut self.files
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

    /// Utilisateurs et groupes décrits en ce moment par `/etc/passwd` et `/etc/group`. Ces fichiers ne sont relus que
    /// s'ils ont changé.
    pub fn users(&self) -> Rc<UserDatabase> {
        self.user_cache.read(&self.files)
    }

    /// Mot de passe d'un compte ; `None` s'il n'existe pas ou s'il est verrouillé. Changer `/etc/shadow` n'y change
    /// rien : il ne contient que des empreintes factices.
    pub fn password_of(&self, user: &str) -> Option<&str> {
        let account = self.accounts.iter().find(|account| account.user() == user);
        account?.password()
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
    links: Vec<(String, String)>,
    attributes: Vec<(String, NodeAttributes)>,
    /// Crontabs des utilisateurs ; `None` : la machine n'a pas de dossier de crontabs.
    crontabs: Option<Vec<(String, String)>>,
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
            links: Vec::new(),
            attributes: Vec::new(),
            crontabs: None,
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

    /// Lien symbolique, créé après les fichiers.
    pub fn link(mut self, path: impl Into<String>, target: impl Into<String>) -> Self {
        self.links.push((path.into(), target.into()));
        self
    }

    /// Imposés après les fichiers et les liens, sans suivre un lien.
    pub fn attributes(mut self, path: impl Into<String>, attributes: NodeAttributes) -> Self {
        self.attributes.push((path.into(), attributes));
        self
    }

    /// Dossier des crontabs (`/var/spool/cron/crontabs`), créé une fois la machine préparée, même vide.
    pub fn crontabs_directory(mut self) -> Self {
        self.crontabs.get_or_insert_default();
        self
    }

    /// Crontab d'un utilisateur, écrite dans le dossier des crontabs.
    pub fn crontab(mut self, user: impl Into<String>, text: impl Into<String>) -> Self {
        let crontabs = self.crontabs.get_or_insert_default();
        crontabs.push((user.into(), text.into()));
        self
    }

    pub fn service(mut self, service: Rc<dyn Service>) -> Self {
        self.services.push(service);
        self
    }

    /// Compte de la machine. Son dossier personnel lui appartient s'il existe : un dossier vide se déclare avec
    /// [`HostBuilder::directory`].
    pub fn account(mut self, account: Account) -> Self {
        self.accounts.push(account);
        self
    }

    /// Ajoute le compte du joueur, sauf si la mission l'a déjà décrit.
    pub(super) fn with_player(self) -> Self {
        let player = Account::player();
        let is_known = |account: &Account| account.user() == player.user();
        if self.accounts.iter().any(is_known) {
            self
        } else {
            self.account(player)
        }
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
        for (path, target) in &self.links {
            disk.add_link(path, target)?;
        }
        for (path, attributes) in &self.attributes {
            disk.apply(path, *attributes)?;
        }
        Ok(Host {
            files: disk.finish(&self.accounts, self.crontabs.as_deref())?,
            ip: self.ip,
            hostname: self.hostname,
            os: self.os,
            is_up: self.is_up,
            services: self.services,
            accounts: self.accounts,
            user_cache: UserCache::default(),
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
