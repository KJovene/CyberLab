use std::collections::BTreeSet;
use std::fmt;
use std::rc::Rc;

use super::disk_setup::DiskSetup;
use super::processes::{
    LoginLog, NewProcess, PLAYER_UPTIME_S, Pid, Process, ProcessTable, server_uptime_s, unit_of,
};
use super::sudoers::{Sudoers, SudoersCache, SudoersReading};
use super::users::UserCache;
use super::watches::{FileWatch, WatchedFile};
use super::{Account, NodeAttributes, Service, UserDatabase, WorldError};
use crate::events::GameEvent;
use crate::limits::{Budget, Interruption};
use crate::vfs::{Credentials, Vfs};

/// Désigne une machine de son monde.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostId(pub(super) u32);

/// Machine du monde simulé, prête à jouer.
#[derive(Clone)]
pub struct Host {
    ip: String,
    hostname: String,
    os: String,
    is_up: bool,
    files: Vfs,
    services: Vec<Rc<dyn Service>>,
    accounts: Vec<Account>,
    processes: ProcessTable,
    logins: LoginLog,
    user_cache: UserCache,
    sudoers_cache: SudoersCache,
    watches: Vec<WatchedFile>,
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

    /// Pour changer les fichiers du disque, jamais pour le remplacer par un autre : ce qui est retenu des comptes et des
    /// règles de sudo (`UserCache`, `SudoersCache`) est valable tant que leurs fichiers ont le même état ([`WriteState`]),
    /// et un disque neuf pourrait redonner les mêmes états avec un autre contenu.
    pub fn files_mut(&mut self) -> &mut Vfs {
        &mut self.files
    }

    /// Services qui écoutent. Celui dont l'unité est arrêtée, ou dont le processus principal est suspendu, n'en est
    /// plus.
    pub fn services(&self) -> impl Iterator<Item = &Rc<dyn Service>> {
        let services = self.services.iter();
        services.filter(|service| self.processes.answers(&unit_of(service.as_ref())))
    }

    /// Service qui écoute sur `port`. Clone le `Rc` pour l'appeler pendant que le monde est modifiable.
    pub fn service_on(&self, port: u16) -> Option<&Rc<dyn Service>> {
        self.services().find(|service| service.port() == port)
    }

    pub fn processes(&self) -> &ProcessTable {
        &self.processes
    }

    pub fn processes_mut(&mut self) -> &mut ProcessTable {
        &mut self.processes
    }

    /// Connexions ouvertes pendant la partie.
    pub fn logins(&self) -> &LoginLog {
        &self.logins
    }

    pub fn logins_mut(&mut self) -> &mut LoginLog {
        &mut self.logins
    }

    /// Relance ce que cron et les services doivent relancer à cette heure : voir
    /// [`World::respawn_due`](super::World::respawn_due).
    pub(super) fn respawn_due(
        &mut self,
        now_ms: i64,
        charge: &mut dyn FnMut(u64),
    ) -> Vec<GameEvent> {
        let started = self.processes.respawn_due(&self.files, now_ms, charge);
        let started = started
            .into_iter()
            .filter_map(|pid| self.processes.get(pid));
        let events = started.map(|process| GameEvent::ProcessRespawned {
            host: self.ip.clone(),
            pid: process.pid().get(),
            command: process.command().to_owned(),
            user: process.user().to_owned(),
        });
        events.collect()
    }

    pub(super) fn watches(&self) -> &[WatchedFile] {
        &self.watches
    }

    /// Fichiers surveillés et leur dernier état vu, écrits pour être comparés.
    #[cfg(test)]
    pub(crate) fn watched_state(&self) -> String {
        format!("{:?}", self.watches)
    }

    /// Voir [`World::check_watches`](super::World::check_watches).
    pub(super) fn check_watches(
        &mut self,
        budget: &dyn Budget,
        events: &mut Vec<GameEvent>,
    ) -> Result<(), Interruption> {
        for watched in &mut self.watches {
            events.extend(watched.check(&self.ip, &self.files, budget)?);
        }
        Ok(())
    }

    /// Contenu d'un fichier lu par le système (droits de root) ; `None` s'il est absent ou illisible.
    pub fn read_text(&self, path: &str) -> Option<&str> {
        self.files.read_as_root(path).map(|(_, text)| text)
    }

    /// Utilisateurs et groupes décrits en ce moment par `/etc/passwd` et `/etc/group`. Ces fichiers ne sont relus que
    /// s'ils ont changé.
    pub fn users(&self) -> Rc<UserDatabase> {
        self.users_and_work().0
    }

    /// Comme [`Host::users`], avec le travail fait pour les lire, en caractères.
    pub(crate) fn users_and_work(&self) -> (Rc<UserDatabase>, u64) {
        self.user_cache.read(&self.files)
    }

    /// Règles de `sudo` qui concernent `who`, et ce que les lire a demandé ; sans `/etc/sudoers`, il n'y en a aucune.
    /// `users` : les comptes en ce moment, voir [`Host::users`].
    pub(crate) fn sudoers(
        &self,
        who: &Credentials,
        users: &Rc<UserDatabase>,
    ) -> (Rc<Sudoers>, SudoersReading) {
        self.sudoers_cache.read(self, who, users)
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
    services: Vec<Rc<dyn Service>>,
    accounts: Vec<Account>,
    links: Vec<(String, String)>,
    attributes: Vec<(String, NodeAttributes)>,
    processes: Vec<Process>,
    watches: Vec<FileWatch>,
    /// Absent : la machine n'a même pas le dossier des crontabs.
    crontabs: Option<Vec<(String, String)>>,
    /// Temps écoulé depuis son démarrage au début de la partie.
    uptime_s: i64,
}

impl HostBuilder {
    pub fn new(ip: impl Into<String>, hostname: impl Into<String>, os: impl Into<String>) -> Self {
        let ip = ip.into();
        Self {
            uptime_s: server_uptime_s(&ip),
            ip,
            hostname: hostname.into(),
            os: os.into(),
            is_up: true,
            directories: Vec::new(),
            files: Vec::new(),
            services: Vec::new(),
            accounts: Vec::new(),
            links: Vec::new(),
            attributes: Vec::new(),
            processes: Vec::new(),
            watches: Vec::new(),
            crontabs: None,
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

    /// Processus qui tourne déjà au début de la partie, en plus de ceux du système et des services. S'il appartient à
    /// une unité, il remplace les processus que le jeu lui donne.
    pub fn process(mut self, pid: Pid, process: NewProcess) -> Self {
        self.processes.push(process.with_pid(pid));
        self
    }

    /// Crontabs des utilisateurs : le nom de chacun et son texte. Une liste vide crée seulement leur dossier.
    pub fn crontabs<U: Into<String>, T: Into<String>>(
        mut self,
        crontabs: impl IntoIterator<Item = (U, T)>,
    ) -> Self {
        let crontabs = crontabs.into_iter();
        self.crontabs = Some(
            crontabs
                .map(|(user, text)| (user.into(), text.into()))
                .collect(),
        );
        self
    }

    /// Fichier surveillé. Son contenu au début de la partie n'est pas testé.
    pub fn watch(mut self, watch: FileWatch) -> Self {
        self.watches.push(watch);
        self
    }

    /// Fait de la machine celle du joueur : elle vient de démarrer et a son compte, sauf si la mission l'a déjà décrit.
    pub(super) fn with_player(mut self) -> Self {
        self.uptime_s = PLAYER_UPTIME_S;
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
        disk.add_system_files(&self.accounts)?;
        if let Some(crontabs) = &self.crontabs {
            disk.add_crontabs(crontabs)?;
        }
        let services = self.services.iter();
        let units: Vec<String> = services.map(|service| unit_of(service.as_ref())).collect();
        let booted_at_ms = created_at_ms.saturating_sub(self.uptime_s * 1_000);
        let files = disk.finish();
        let watches = self.watches.into_iter();
        Ok(Host {
            watches: watches
                .map(|watch| WatchedFile::new(watch, &files))
                .collect(),
            files,
            processes: ProcessTable::at_start(booted_at_ms, &units, self.processes),
            logins: LoginLog::default(),
            ip: self.ip,
            hostname: self.hostname,
            os: self.os,
            is_up: self.is_up,
            services: self.services,
            accounts: self.accounts,
            user_cache: UserCache::default(),
            sudoers_cache: SudoersCache::default(),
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
