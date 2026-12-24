//! Shell ouvert dans le terminal du joueur, et les processus qui l'accompagnent dans la table de sa machine.

use crate::limits::MAX_COMMAND_TEXT;
use crate::text::cut;
use crate::vfs::Credentials;
use crate::world::{HostId, NewProcess, Percent, Pid, World};

/// Qui a ouvert un shell, et où : rien n'y change ensuite.
#[derive(Debug)]
pub(super) struct Frame {
    pub(super) host: HostId,
    pub(super) home: String,
    /// Ouvert par `su -` ou `sudo -i`.
    pub(super) is_login_shell: bool,
    /// Sans `/dev/` : `pts/0`.
    pub(super) terminal: String,
    /// Numéro du shell, `$$` ; `None` quand la table de la machine était pleine.
    pub(super) pid: Option<Pid>,
    /// Le shell et ce qui l'a ouvert : ils disparaissent avec lui, et en tuer un le ferme.
    pub(super) processes: Vec<Pid>,
}

/// Shell à ouvrir par-dessus un autre, dans le même terminal.
#[derive(Debug, Clone)]
pub(crate) struct NewShell {
    pub(crate) user: Credentials,
    /// Shell de connexion : il oublie les variables du précédent et s'ouvre dans le dossier personnel.
    pub(crate) is_login_shell: bool,
    /// Commande qui l'ouvre, telle que `ps` la montre : `su - admin`.
    pub(crate) launcher: String,
}

impl Frame {
    /// Terminal du joueur sur sa machine, ouvert au début de la partie.
    pub(super) fn of_player(player: &Credentials, home: String, world: &mut World) -> Self {
        let now_ms = world.clock().now_ms();
        let host = world.attacker();
        let table = world.host_mut(host).processes_mut();
        let terminal = table.free_terminal();
        let window = NewProcess::new(player.user(), "/usr/bin/qterminal", now_ms)
            .with_cpu(Percent::tenths(3))
            .with_memory(Percent::tenths(44))
            .with_sizes(427_016, 89_404)
            .in_state("Sl");
        let window = table.spawn(window);
        let shell = NewProcess::new(player.user(), "bash", now_ms)
            .child_of(window.unwrap_or(Pid::INIT))
            .on_terminal(terminal.as_str())
            .with_memory(Percent::tenths(2))
            .with_sizes(9_128, 5_376)
            .in_state("Ss");
        let pid = table.spawn(shell);
        Self {
            host,
            home,
            is_login_shell: false,
            terminal,
            pid,
            processes: window.into_iter().chain(pid).collect(),
        }
    }

    /// Shell ouvert par `su` ou `sudo` depuis celui-ci. La commande qui l'ouvre tourne en root et attend sa fin.
    pub(super) fn switched(&self, new: &NewShell, home: String, world: &mut World) -> Self {
        let now_ms = world.clock().now_ms();
        let table = world.host_mut(self.host).processes_mut();
        let process = |user: &str, command: &str, parent: Option<Pid>| {
            NewProcess::new(user, command, now_ms)
                .child_of(parent.unwrap_or(Pid::INIT))
                .on_terminal(self.terminal.as_str())
                .with_memory(Percent::tenths(3))
        };
        let launcher = cut(&new.launcher, MAX_COMMAND_TEXT).unwrap_or(&new.launcher);
        let launcher = process("root", launcher, self.pid)
            .with_sizes(10_504, 4_752)
            .in_state("S+");
        let launcher = table.spawn(launcher);
        let name = if new.is_login_shell { "-bash" } else { "bash" };
        let shell = process(new.user.user(), name, launcher)
            .with_sizes(8_928, 5_112)
            .in_state("S");
        let pid = table.spawn(shell);
        Self {
            host: self.host,
            home,
            is_login_shell: new.is_login_shell,
            terminal: self.terminal.clone(),
            pid,
            processes: launcher.into_iter().chain(pid).collect(),
        }
    }

    /// Termine les processus du shell, qui se ferme.
    pub(super) fn end_processes(&self, world: &mut World) {
        if !self.processes.is_empty() {
            let table = world.host_mut(self.host).processes_mut();
            table.end(&self.processes);
        }
    }
}
