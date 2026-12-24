use std::rc::Rc;

use super::frame::{Frame, NewShell};
use super::{Environment, SavedVariable};
use crate::events::{EventLog, GameEvent};
use crate::limits::{Interruption, LimitExceeded, LineWork};
use crate::vfs::{Credentials, NodeKind, Vfs, VfsError};
use crate::world::{HostId, Pid, World};

const DEFAULT_PATH: &str = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
const DEFAULT_SHELL: &str = "/bin/bash";
/// Droits retirés aux fichiers créés, tant que le joueur ne les change pas.
const DEFAULT_UMASK: u32 = 0o022;
const PERMISSION_BITS: u32 = 0o777;

/// État d'un shell ouvert. Un sous-shell travaille sur une copie, qui coûte peu : rien n'en ressort que sa sortie et
/// son code.
#[derive(Debug, Clone)]
pub(crate) struct ShellState {
    frame: Rc<Frame>,
    /// Utilisateur du shell ; `sudo commande` en met un autre à sa place, le temps de la commande.
    credentials: Rc<Credentials>,
    directory: String,
    /// Numéro du dossier courant, connu après un `cd` : il le désigne encore si le dossier est déplacé.
    directory_ino: Option<u64>,
    umask: u32,
    environment: Rc<Environment>,
    last_status: u8,
}

impl ShellState {
    /// Shell du joueur sur sa machine, ouvert au début de la partie.
    pub(super) fn of_player(world: &mut World) -> Self {
        let player = world.player();
        let home = format!("/home/{}", player.user());
        let frame = Frame::of_player(&player, home.clone(), world);
        let hostname = world.host(frame.host).hostname();
        let environment = login_environment(player.user(), &home, &home, hostname);
        Self::opened(frame, player, home, environment)
    }

    /// Shell d'un autre utilisateur, ouvert par `su` ou `sudo` depuis celui-ci, qui attend sa fin. Le texte est un
    /// avertissement à montrer, vide le plus souvent.
    pub(crate) fn switch_user(
        &self,
        new: NewShell,
        world: &mut World,
    ) -> Result<(Self, String), LimitExceeded> {
        let host = world.host(self.host());
        let users = host.users();
        let user = new.user.user();
        let account = users.find_user(user);
        let home = match account {
            Some(account) => account.home().to_owned(),
            None if new.user.is_root() => "/root".to_owned(),
            None => format!("/home/{user}"),
        };
        let mut warning = String::new();
        let (directory, environment) = if new.is_login_shell {
            let info = host.files().stat(&home, &new.user);
            let is_directory = info.is_ok_and(|info| info.kind() == NodeKind::Directory);
            let directory = if is_directory {
                home.clone()
            } else {
                warning = format!(
                    "su: warning: cannot change directory to {home}: No such file or directory"
                );
                "/".to_owned()
            };
            let opened = login_environment(user, &home, &directory, host.hostname());
            (directory, opened.awaited_by(&self.environment)?)
        } else {
            let shell = account.map_or(DEFAULT_SHELL, |account| account.shell());
            self.environment.check_copy()?;
            let mut environment = Environment::clone(&self.environment);
            environment.set("HOME", home.as_str())?;
            environment.set("SHELL", shell)?;
            if !new.user.is_root() {
                environment.set("USER", user)?;
                environment.set("LOGNAME", user)?;
            }
            for name in ["HOME", "SHELL", "USER", "LOGNAME"] {
                environment.export(name)?;
            }
            (self.directory.clone(), environment)
        };
        let frame = self.frame.switched(&new, home, world);
        Ok((
            Self::opened(frame, new.user, directory, environment),
            warning,
        ))
    }

    fn opened(
        frame: Frame,
        credentials: Credentials,
        directory: String,
        environment: Environment,
    ) -> Self {
        Self {
            frame: Rc::new(frame),
            credentials: Rc::new(credentials),
            directory,
            directory_ino: None,
            umask: DEFAULT_UMASK,
            environment: Rc::new(environment),
            last_status: 0,
        }
    }

    /// Le même shell, avec ses propres variables. Contrairement à un sous-shell, personne ne l'attend : la place des
    /// variables n'est pas comptée deux fois.
    pub(super) fn separate(&self) -> Self {
        Self {
            environment: Rc::new(self.environment.separate()),
            ..self.clone()
        }
    }

    /// Shell d'un script, que celui-ci attend : il hérite du dossier, de l'umask et des seules variables exportées.
    pub(crate) fn child(&self, work: &mut LineWork) -> Result<Self, Interruption> {
        work.charge_uncounted(self.environment.cost_of_copy())?;
        Ok(Self {
            environment: Rc::new(self.environment.for_child()?),
            last_status: 0,
            ..self.clone()
        })
    }

    pub(crate) fn host(&self) -> HostId {
        self.frame.host
    }

    /// Identité des commandes lancées.
    pub(crate) fn credentials(&self) -> &Rc<Credentials> {
        &self.credentials
    }

    /// Change l'identité des commandes lancées, et rend la précédente, à remettre ensuite.
    pub(crate) fn replace_credentials(&mut self, credentials: Rc<Credentials>) -> Rc<Credentials> {
        std::mem::replace(&mut self.credentials, credentials)
    }

    /// Numéro du shell, `$$` ; `None` quand la table des processus était pleine à son ouverture.
    pub(crate) fn pid(&self) -> Option<Pid> {
        self.frame.pid
    }

    /// Terminal, sans `/dev/` : `pts/0`.
    pub(crate) fn terminal(&self) -> &str {
        &self.frame.terminal
    }

    /// Shell de connexion : `su -`, `sudo -i`.
    pub(crate) fn is_login_shell(&self) -> bool {
        self.frame.is_login_shell
    }

    /// Processus qui se terminent avec le shell.
    pub(super) fn processes(&self) -> impl Iterator<Item = Pid> {
        self.frame.processes.iter().copied()
    }

    pub(super) fn end_processes(&self, world: &mut World) {
        self.frame.end_processes(world);
    }

    /// Dossier personnel.
    pub(crate) fn home(&self) -> &str {
        &self.frame.home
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
    /// Les copier est un travail que la référence ne compte pas.
    pub(crate) fn environment_mut(
        &mut self,
        work: &mut LineWork,
    ) -> Result<&mut Environment, Interruption> {
        if Rc::strong_count(&self.environment) > 1 {
            self.environment.check_copy()?;
            work.charge_uncounted(self.environment.cost_of_copy())?;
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

    /// Chemin absolu d'un fichier désigné comme sur la ligne de commande. Ajoute à `work` le travail de le lire.
    pub(crate) fn resolve(&self, name: &str, work: &mut u64) -> String {
        Vfs::resolve_counting(self.directory(), name, self.home(), work)
    }

    /// Lit un fichier avec l'identité du shell, et note la lecture. `name` : tel qu'il est écrit ; `path` : son chemin.
    pub(crate) fn read_file(
        &self,
        name: &str,
        path: String,
        world: &World,
        events: &mut EventLog,
    ) -> Result<String, VfsError> {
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
            Some("") => "~".to_owned(),
            // Sous un dossier personnel `/`, rien ne s'abrège.
            Some(rest) if rest.starts_with('/') && self.home() != "/" => format!("~{rest}"),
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

/// Variables d'un shell de connexion qui s'ouvre dans `directory`, toutes exportées.
fn login_environment(user: &str, home: &str, directory: &str, hostname: &str) -> Environment {
    let mut environment = Environment::exporting(&[
        ("HOME", home),
        ("USER", user),
        ("LOGNAME", user),
        ("PWD", directory),
        ("PATH", DEFAULT_PATH),
        ("SHELL", DEFAULT_SHELL),
        ("HOSTNAME", hostname),
        ("TERM", "xterm-256color"),
        ("LANG", "C.UTF-8"),
    ]);
    // Exportée sans valeur, comme par bash.
    environment.export_name("OLDPWD");
    environment
}
