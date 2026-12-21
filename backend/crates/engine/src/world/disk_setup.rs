use std::ops::ControlFlow;

use super::WorldError;
use super::accounts::Account;
use super::node_attributes::NodeAttributes;
use super::shadow::shadow_file;
use super::sudoers::SUDOERS_PATH;
use super::users::{GROUP_PATH, PASSWD_PATH, SHADOW_GID, UserDatabase};
use crate::vfs::{
    Author, Credentials, DIRECTORY_MODE, FILE_MODE, NodeKind, Permissions, Vfs, VfsError, WriteMode,
};

const DEBIAN_SUDOERS: &str = include_str!("debian_sudoers");
const CRONTABS_DIRECTORY: &str = "/var/spool/cron/crontabs";
/// Groupe `crontab` de Debian.
const CRONTAB_GID: u32 = 101;

/// Disque d'une machine en construction. Un refus dit quel chemin de quelle machine pose problème.
pub(super) struct DiskSetup {
    hostname: String,
    files: Vfs,
    /// Le monde lui-même, à la date de début de la partie.
    author: Author<'static>,
    created_at_ms: i64,
}

impl DiskSetup {
    pub(super) fn new(hostname: &str, created_at_ms: i64) -> Self {
        Self {
            hostname: hostname.to_owned(),
            files: Vfs::new(created_at_ms),
            author: Author::world(created_at_ms),
            created_at_ms,
        }
    }

    /// Crée un dossier et ceux qui y mènent.
    pub(super) fn add_directory(&mut self, path: &str) -> Result<(), WorldError> {
        self.on(path, |files, world| {
            files.create_directories(path, DIRECTORY_MODE, DIRECTORY_MODE, world)
        })
    }

    /// Écrit un fichier et crée les dossiers qui y mènent.
    pub(super) fn add_file(&mut self, path: &str, content: &str) -> Result<(), WorldError> {
        if let Some((directory, _)) = path.rsplit_once('/') {
            self.add_directory(directory)?;
        }
        self.on(path, |files, world| {
            files.write(path, content, WriteMode::Replace, FILE_MODE, world)
        })
    }

    pub(super) fn add_link(&mut self, path: &str, target: &str) -> Result<(), WorldError> {
        self.on(path, |files, world| files.symlink(target, path, world))
    }

    /// Impose propriétaire, groupe, droits et date, sans suivre un lien.
    pub(super) fn apply(
        &mut self,
        path: &str,
        attributes: NodeAttributes,
    ) -> Result<(), WorldError> {
        let created_at_ms = self.created_at_ms;
        self.on(path, |files, _| {
            let current = files.lstat(path, &Credentials::root())?.permissions();
            let permissions = Permissions::new(
                attributes.owner.unwrap_or(current.owner()),
                attributes.group.unwrap_or(current.group()),
                attributes.mode.unwrap_or(current.mode()),
            );
            files.set_permissions(path, permissions)?;
            match attributes.age_ms {
                Some(age) => files.impose_mtime(path, created_at_ms - age),
                None => Ok(()),
            }
        })
    }

    /// Ajoute ce que tout système Linux possède et que la mission n'a pas fourni, donne à chaque compte son dossier
    /// personnel, puis écrit les crontabs.
    pub(super) fn finish(
        mut self,
        accounts: &[Account],
        crontabs: Option<&[(String, String)]>,
    ) -> Result<Vfs, WorldError> {
        let users = UserDatabase::with_accounts(accounts);
        let shadow = shadow_file(&users, accounts);
        self.ensure_file(PASSWD_PATH, &users.passwd_file(), (0, 0o644))?;
        self.ensure_file(GROUP_PATH, &users.group_file(), (0, 0o644))?;
        self.ensure_file("/etc/shadow", &shadow, (SHADOW_GID, 0o640))?;
        self.ensure_file(SUDOERS_PATH, DEBIAN_SUDOERS, (0, 0o440))?;
        if self.is_missing("/etc/sudoers.d") {
            self.add_private_directory("/etc/sudoers.d", 0o750)?;
        }
        self.add_private_directory("/root", 0o700)?;
        if self.is_directory("/tmp") {
            self.on("/tmp", |files, _| {
                files.set_permissions("/tmp", Permissions::new(0, 0, 0o1777))
            })?;
        }
        for account in accounts {
            self.assign_home(account)?;
        }
        if let Some(crontabs) = crontabs {
            self.add_crontabs_directory()?;
            for (user, text) in crontabs {
                self.add_crontab(user, text)?;
            }
        }
        Ok(self.files)
    }

    fn add_crontabs_directory(&mut self) -> Result<(), WorldError> {
        if !self.is_missing(CRONTABS_DIRECTORY) {
            return Ok(());
        }
        self.add_directory(CRONTABS_DIRECTORY)?;
        self.on(CRONTABS_DIRECTORY, |files, _| {
            let permissions = Permissions::new(0, CRONTAB_GID, 0o1730);
            files.set_permissions(CRONTABS_DIRECTORY, permissions)
        })
    }

    /// Crontab d'un utilisateur, à son nom, lisible par lui seul, dans le dossier de cron comme sur Debian.
    fn add_crontab(&mut self, user: &str, text: &str) -> Result<(), WorldError> {
        let path = format!("{CRONTABS_DIRECTORY}/{user}");
        if !self.is_missing(&path) {
            return Ok(());
        }
        let users = UserDatabase::read_from(&self.files);
        let owner = users.find_user(user).map_or(0, |found| found.uid());
        self.add_file(&path, text)?;
        self.on(&path, |files, _| {
            files.set_permissions(&path, Permissions::new(owner, CRONTAB_GID, 0o600))
        })
    }

    /// Écrit un fichier du système s'il manque, à root, avec un groupe et un mode.
    fn ensure_file(
        &mut self,
        path: &str,
        content: &str,
        (group, mode): (u32, u32),
    ) -> Result<(), WorldError> {
        if !self.is_missing(path) {
            return Ok(());
        }
        self.add_file(path, content)?;
        self.on(path, |files, _| {
            files.set_permissions(path, Permissions::new(0, group, mode))
        })
    }

    fn add_private_directory(&mut self, path: &str, mode: u32) -> Result<(), WorldError> {
        self.add_directory(path)?;
        self.on(path, |files, _| {
            files.set_permissions(path, Permissions::new(0, 0, mode))
        })
    }

    /// Donne à un compte son dossier personnel, s'il existe sous `/home`, et le ferme aux autres.
    fn assign_home(&mut self, account: &Account) -> Result<(), WorldError> {
        let home = account.home();
        if account.is_root() || !home.starts_with("/home/") || !self.is_directory(&home) {
            return Ok(());
        }
        let users = UserDatabase::read_from(&self.files);
        let Some(owner) = users.credentials_of(account.user()) else {
            return Ok(());
        };
        let (uid, gid) = (owner.uid(), owner.gid());
        self.on(&home, |files, _| {
            files.assign_tree(&home, uid, gid)?;
            files.set_permissions(&home, Permissions::new(uid, gid, 0o750))
        })?;
        self.protect_ssh_keys(&format!("{home}/.ssh"), uid, gid)
    }

    /// Ferme aux autres un dossier `.ssh`, les clés privées et la liste des clés autorisées qu'il contient : sshd
    /// l'exige.
    fn protect_ssh_keys(&mut self, directory: &str, uid: u32, gid: u32) -> Result<(), WorldError> {
        if !self.is_directory(directory) {
            return Ok(());
        }
        self.on(directory, |files, _| {
            files.set_permissions(directory, Permissions::new(uid, gid, 0o700))?;
            let mut keys = Vec::new();
            let _ = files.visit_tree(directory, |entry| {
                let name = entry.name();
                let is_private_key = name.starts_with("id_") && !name.ends_with(".pub");
                let is_secret = is_private_key || name == "authorized_keys";
                if is_secret && entry.info().kind() == NodeKind::File {
                    keys.push(entry.real_path());
                }
                ControlFlow::<()>::Continue(())
            })?;
            for path in keys {
                files.set_permissions(&path, Permissions::new(uid, gid, 0o600))?;
            }
            Ok(())
        })
    }

    fn is_directory(&self, path: &str) -> bool {
        let info = self.files.lstat(path, &Credentials::root());
        info.is_ok_and(|info| info.kind() == NodeKind::Directory)
    }

    fn is_missing(&self, path: &str) -> bool {
        self.files.lstat(path, &Credentials::root()).is_err()
    }

    /// Applique un changement au disque et note le chemin concerné s'il est refusé.
    fn on(
        &mut self,
        path: &str,
        change: impl FnOnce(&mut Vfs, &Author<'_>) -> Result<(), VfsError>,
    ) -> Result<(), WorldError> {
        change(&mut self.files, &self.author).map_err(|source| WorldError::Disk {
            hostname: self.hostname.clone(),
            path: path.to_owned(),
            source,
        })
    }
}
