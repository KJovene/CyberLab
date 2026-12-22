use std::rc::Rc;

use super::{Environment, SavedVariable};
use crate::events::{EventLog, GameEvent};
use crate::limits::LimitExceeded;
use crate::vfs::{Credentials, Vfs, VfsError};
use crate::world::{HostId, World};

const DEFAULT_PATH: &str = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/// Droits retirés aux fichiers créés, tant que le joueur ne les change pas.
const DEFAULT_UMASK: u32 = 0o022;
const PERMISSION_BITS: u32 = 0o777;

/// État d'un shell ouvert. Un sous-shell travaille sur une copie, qui coûte peu : rien n'en ressort que sa sortie et
/// son code.
#[derive(Debug, Clone)]
pub(crate) struct ShellState {
    login: Rc<Login>,
    directory: String,
    /// Numéro du dossier courant, connu après un `cd` : il le désigne encore si le dossier est déplacé.
    directory_ino: Option<u64>,
    umask: u32,
    environment: Rc<Environment>,
    last_status: u8,
}

/// Qui a ouvert le shell, et où : rien n'y change ensuite.
#[derive(Debug)]
struct Login {
    host: HostId,
    credentials: Credentials,
    home: String,
}

impl ShellState {
    /// Shell de connexion d'un utilisateur, dans son dossier personnel.
    pub(crate) fn log_in(world: &World, host: HostId, credentials: Credentials) -> Self {
        let home = format!("/home/{}", credentials.user());
        let environment = login_environment(credentials.user(), &home, world.host(host).hostname());
        Self {
            directory: home.clone(),
            directory_ino: None,
            umask: DEFAULT_UMASK,
            environment: Rc::new(environment),
            last_status: 0,
            login: Rc::new(Login {
                host,
                credentials,
                home,
            }),
        }
    }

    /// Shell d'un script, que celui-ci attend : il hérite du dossier, de l'umask et des seules variables exportées.
    pub(crate) fn child(&self) -> Result<Self, LimitExceeded> {
        Ok(Self {
            environment: Rc::new(self.environment.for_child()?),
            last_status: 0,
            ..self.clone()
        })
    }

    pub(crate) fn host(&self) -> HostId {
        self.login.host
    }

    pub(crate) fn credentials(&self) -> &Credentials {
        &self.login.credentials
    }

    /// Dossier personnel.
    pub(crate) fn home(&self) -> &str {
        &self.login.home
    }

    /// Dossier courant.
    pub(crate) fn directory(&self) -> &str {
        &self.directory
    }

    pub(crate) fn directory_ino(&self) -> Option<u64> {
        self.directory_ino
    }

    pub(crate) fn change_directory(&mut self, directory: String, ino: u64) {
        self.directory = directory;
        self.directory_ino = Some(ino);
    }

    pub(crate) fn umask(&self) -> u32 {
        self.umask
    }

    pub(crate) fn set_umask(&mut self, umask: u32) {
        self.umask = umask & PERMISSION_BITS;
    }

    pub(crate) fn environment(&self) -> &Environment {
        &self.environment
    }

    /// Les variables, copiées d'abord si un shell qui attend les partage : c'est cette copie que la place peut refuser.
    pub(crate) fn environment_mut(&mut self) -> Result<&mut Environment, LimitExceeded> {
        if Rc::strong_count(&self.environment) > 1 {
            self.environment.check_copy()?;
        }
        Ok(Rc::make_mut(&mut self.environment))
    }

    /// Remet une variable mise de côté dans les variables de ce shell.
    pub(crate) fn restore(&mut self, saved: SavedVariable) {
        Rc::make_mut(&mut self.environment).restore(saved);
    }

    /// `$?`
    pub(crate) fn last_status(&self) -> u8 {
        self.last_status
    }

    pub(crate) fn set_last_status(&mut self, status: u8) {
        self.last_status = status;
    }

    /// Lit un fichier désigné comme sur la ligne de commande, avec l'identité du shell, et note la lecture.
    pub(crate) fn read_file(
        &self,
        name: &str,
        world: &World,
        events: &mut EventLog,
    ) -> Result<String, VfsError> {
        let path = Vfs::resolve(self.directory(), name, self.home());
        let who = self.credentials();
        let host = world.host(self.host());
        host.files().check_trailing_slash(name, &path, who)?;
        let text = host.files().read(&path, who)?.to_owned();
        let host = host.ip().to_owned();
        events.emit(GameEvent::FileRead { host, path });
        Ok(text)
    }

    /// Invite : `recrue@kali:~$ `. Le dossier personnel s'abrège en `~`.
    pub(crate) fn prompt(&self, world: &World) -> String {
        let hostname = world.host(self.host()).hostname();
        let machine = hostname.split('.').next().unwrap_or(hostname);
        let directory = match self.directory.strip_prefix(self.home()) {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("~{rest}"),
            _ => self.directory.clone(),
        };
        let user = self.credentials().user();
        let mark = if self.credentials().is_root() {
            '#'
        } else {
            '$'
        };
        format!("{user}@{machine}:{directory}{mark} ")
    }
}

/// Variables d'un shell qui s'ouvre, toutes exportées.
fn login_environment(user: &str, home: &str, hostname: &str) -> Environment {
    let mut environment = Environment::exporting(&[
        ("HOME", home),
        ("USER", user),
        ("LOGNAME", user),
        ("PWD", home),
        ("PATH", DEFAULT_PATH),
        ("SHELL", "/bin/bash"),
        ("HOSTNAME", hostname),
        ("TERM", "xterm-256color"),
        ("LANG", "C.UTF-8"),
    ]);
    // Exportée sans valeur, comme par bash.
    environment.export_name("OLDPWD");
    environment
}
