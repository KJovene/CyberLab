use std::collections::BTreeMap;
use std::rc::Rc;

use super::{Authentications, Mode, ShellState};
use crate::limits::Nesting;
use crate::vfs::Credentials;
use crate::world::{Pid, Signal, World};

/// Ce que la session garde autour du shell courant : les shells qui attendent sa fin et le programme qui lit les lignes.
///
/// Une commande garde son shell jusqu'à sa fin. Elle ne fait donc que demander d'en ouvrir ou d'en fermer : la session
/// change de shell après la ligne.
#[derive(Clone, Default)]
pub(crate) struct ShellStack {
    /// Du terminal du joueur au shell juste en dessous du courant.
    pub(super) waiting: Vec<WaitingShell>,
    /// Authentifications de `sudo` dans le shell courant.
    pub(super) authentications: Authentications,
    /// Profondeur du shell dont chaque processus fait partie ; 0 pour le terminal du joueur.
    pub(super) depths: BTreeMap<Pid, usize>,
    pub(super) change: Option<ShellChange>,
    pub(super) program: Option<OpenProgram>,
}

/// Shell qui attend la fin de ceux ouverts par-dessus.
#[derive(Clone)]
pub(super) struct WaitingShell {
    pub(super) shell: ShellState,
    pub(super) authentications: Authentications,
}

/// Changement de shell demandé par la ligne en cours.
#[derive(Clone)]
pub(super) enum ShellChange {
    Open(ShellState),
    /// Ferme les shells à partir de cette profondeur ; `signal` les a tués, ou aucun après un `exit`.
    Close {
        depth: usize,
        signal: Option<Signal>,
    },
}

/// Programme qui lit les lignes, avec l'identité et le niveau d'exécution de la commande qui l'a ouvert.
#[derive(Clone)]
pub(in crate::shell) struct OpenProgram {
    pub(in crate::shell) mode: Box<dyn Mode>,
    pub(in crate::shell) credentials: Rc<Credentials>,
    pub(in crate::shell) nesting: Nesting,
}

impl ShellStack {
    /// Demande à la session de passer dans `shell`.
    pub(crate) fn open(&mut self, shell: ShellState) {
        self.change = Some(ShellChange::Open(shell));
    }

    /// Ferme le shell `current` ; faux si c'est celui du joueur, qui reste ouvert.
    pub(crate) fn close_current(&mut self, current: &ShellState, world: &mut World) -> bool {
        let depth = self.waiting.len();
        if depth > 0 {
            self.close_from(depth, None, current, world);
        }
        depth > 0
    }

    /// Ferme les shells ouverts à partir de `depth`, 1 au moins, tués par `signal`.
    pub(crate) fn kill_from(
        &mut self,
        depth: usize,
        signal: Signal,
        current: &ShellState,
        world: &mut World,
    ) {
        self.close_from(depth, Some(signal), current, world);
    }

    /// Signal qui a tué le shell de la ligne : elle s'arrête.
    pub(crate) fn killing_signal(&self) -> Option<Signal> {
        match self.change {
            Some(ShellChange::Close { signal, .. }) => signal,
            _ => None,
        }
    }

    /// Ferme des shells et termine leurs processus. `current` est le dernier ouvert.
    fn close_from(
        &mut self,
        depth: usize,
        signal: Option<Signal>,
        current: &ShellState,
        world: &mut World,
    ) {
        let above = self
            .waiting
            .iter()
            .skip(depth)
            .map(|waiting| &waiting.shell);
        for shell in above.chain([current]) {
            shell.end_processes(world);
        }
        self.change = Some(ShellChange::Close { depth, signal });
    }

    /// Profondeur du shell dont ce processus fait partie ; `None` s'il n'est à aucun.
    pub(crate) fn depth_of(&self, pid: Pid) -> Option<usize> {
        self.depths.get(&pid).copied()
    }

    pub(crate) fn authentications(&mut self) -> &mut Authentications {
        &mut self.authentications
    }

    /// Donne les lignes suivantes à `mode`, ouvert par une commande lancée par `credentials` à ce niveau.
    pub(crate) fn read_lines(
        &mut self,
        mode: Box<dyn Mode>,
        credentials: Rc<Credentials>,
        nesting: Nesting,
    ) {
        self.program = Some(OpenProgram {
            mode,
            credentials,
            nesting,
        });
    }
}
