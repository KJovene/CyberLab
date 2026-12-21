use super::WorldError;
use super::accounts::{Account, GROUP_PATH, PASSWD_PATH, SHADOW_GID, UserDatabase};
use super::shadow::shadow_file;
use crate::vfs::{Credentials, NodeKind, Permissions, Vfs, VfsError};

const DEBIAN_SUDOERS: &str = include_str!("debian_sudoers");

/// Disque d'une machine en construction. Un refus dit quel chemin de quelle machine pose problème.
pub(super) struct DiskSetup {
    hostname: String,
    files: Vfs,
}

impl DiskSetup {
    pub(super) fn new(hostname: &str, created_at_ms: i64) -> Self {
        Self {
            hostname: hostname.to_owned(),
            files: Vfs::new(created_at_ms),
        }
    }

    /// Crée un dossier et ceux qui y mènent.
    pub(super) fn add_directory(&mut self, path: &str) -> Result<(), WorldError> {
        self.on(path, |files| files.create_directories(path))
    }

    /// Écrit un fichier et crée les dossiers qui y mènent.
    pub(super) fn add_file(&mut self, path: &str, content: &str) -> Result<(), WorldError> {
        if let Some((directory, _)) = path.rsplit_once('/') {
            self.add_directory(directory)?;
        }
        self.on(path, |files| files.write(path, content))
    }

    /// Ajoute ce que tout système Linux possède et que la mission n'a pas fourni, puis donne à chaque compte
    /// son dossier personnel.
    pub(super) fn finish(mut self, accounts: &[Account]) -> Result<Vfs, WorldError> {
        let users = UserDatabase::with_accounts(accounts);
        let shadow = shadow_file(&users, accounts);
        self.ensure_file(PASSWD_PATH, &users.passwd_file(), (0, 0o644))?;
        self.ensure_file(GROUP_PATH, &users.group_file(), (0, 0o644))?;
        self.ensure_file("/etc/shadow", &shadow, (SHADOW_GID, 0o640))?;
        self.ensure_file("/etc/sudoers", DEBIAN_SUDOERS, (0, 0o440))?;
        if self.is_missing("/etc/sudoers.d") {
            self.add_private_directory("/etc/sudoers.d", 0o750)?;
        }
        self.add_private_directory("/root", 0o700)?;
        for account in accounts {
            self.assign_home(account)?;
        }
        Ok(self.files)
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
        self.on(path, |files| {
            files.set_permissions(path, Permissions::new(0, group, mode))
        })
    }

    fn add_private_directory(&mut self, path: &str, mode: u32) -> Result<(), WorldError> {
        self.add_directory(path)?;
        self.on(path, |files| {
            files.set_permissions(path, Permissions::new(0, 0, mode))
        })
    }

    /// Donne à un compte son dossier personnel, s'il existe, et le ferme aux autres.
    fn assign_home(&mut self, account: &Account) -> Result<(), WorldError> {
        let home = account.home();
        let kind = self.files.lstat(&home, &Credentials::root());
        let owner = UserDatabase::read_from(&self.files).credentials_of(account.user());
        let Some(owner) = owner else { return Ok(()) };
        if !kind.is_ok_and(|info| info.kind() == NodeKind::Directory) {
            return Ok(());
        }
        let (uid, gid) = (owner.uid(), owner.gid());
        self.on(&home, |files| {
            files.assign_tree(&home, uid, gid)?;
            files.set_permissions(&home, Permissions::new(uid, gid, 0o750))
        })
    }

    fn is_missing(&self, path: &str) -> bool {
        self.files.lstat(path, &Credentials::root()).is_err()
    }

    /// Applique un changement au disque et note le chemin concerné s'il est refusé.
    fn on(
        &mut self,
        path: &str,
        change: impl FnOnce(&mut Vfs) -> Result<(), VfsError>,
    ) -> Result<(), WorldError> {
        change(&mut self.files).map_err(|source| WorldError::Disk {
            hostname: self.hostname.clone(),
            path: path.to_owned(),
            source,
        })
    }
}
