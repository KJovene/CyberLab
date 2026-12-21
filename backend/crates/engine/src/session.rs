//! Session ouverte sur une machine.

use crate::vfs::Credentials;
use crate::world::{HostId, World};

/// Qui tape les commandes, sur quelle machine et depuis quel dossier.
#[derive(Debug, Clone)]
pub(crate) struct Session {
    host: HostId,
    credentials: Credentials,
    home: String,
    directory: String,
}

impl Session {
    /// Session du joueur sur sa machine, dans son dossier personnel.
    pub(crate) fn of_player(world: &World) -> Self {
        let credentials = world.player();
        let home = format!("/home/{}", credentials.user());
        Self {
            host: world.attacker(),
            directory: home.clone(),
            home,
            credentials,
        }
    }

    pub(crate) fn host(&self) -> HostId {
        self.host
    }

    pub(crate) fn credentials(&self) -> &Credentials {
        &self.credentials
    }

    /// Dossier personnel.
    pub(crate) fn home(&self) -> &str {
        &self.home
    }

    /// Dossier courant.
    pub(crate) fn directory(&self) -> &str {
        &self.directory
    }

    pub(crate) fn change_directory(&mut self, directory: String) {
        self.directory = directory;
    }

    /// Invite : `recrue@kali:~$ `. Le dossier personnel s'abrège en `~`.
    pub(crate) fn prompt(&self, world: &World) -> String {
        let hostname = world.host(self.host).hostname();
        let machine = hostname.split('.').next().unwrap_or(hostname);
        let directory = match self.directory.strip_prefix(&self.home) {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("~{rest}"),
            _ => self.directory.clone(),
        };
        let user = self.credentials.user();
        let mark = if self.credentials.uid() == 0 {
            '#'
        } else {
            '$'
        };
        format!("{user}@{machine}:{directory}{mark} ")
    }
}
