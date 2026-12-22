use super::action_limits::journaled_bytes;
use super::{RunAction, RunTotals, SavedAction};

/// Actions de la partie, dans l'ordre : ce qui est sauvegardé, et de quoi la rejouer.
#[derive(Debug, Default)]
pub(super) struct Journal {
    actions: Vec<SavedAction>,
    /// Actions qui ont avancé l'horloge.
    clock_steps: u64,
    /// Octets des fichiers écrits par le joueur, dans le journal enregistré.
    file_bytes: usize,
}

/// Place réservée dans le journal pour un fichier écrit par le joueur.
#[derive(Debug, Clone, Copy)]
pub(super) struct FileEntry {
    /// La dernière action écrivait déjà ce fichier : celle-ci la remplace, à la même heure.
    pub(super) replaces_last: bool,
    file_bytes: usize,
}

impl Journal {
    pub(super) fn append(&mut self, action: SavedAction) {
        self.clock_steps += u64::from(action.advances_clock());
        self.actions.push(action);
    }

    /// Place pour écrire un fichier ; `None` si la partie en a déjà trop écrit. `merges` : deux écritures de suite du même
    /// fichier n'en font qu'une.
    pub(super) fn room_for(&self, write: &RunAction, merges: bool) -> Option<FileEntry> {
        let replaced = self
            .last_write()
            .filter(|last| merges && is_same_file(last, write));
        let freed = replaced.map_or(0, journaled_bytes);
        let file_bytes = self.file_bytes - freed + journaled_bytes(write);
        (file_bytes <= RunTotals::MAX_FILE_BYTES).then_some(FileEntry {
            replaces_last: replaced.is_some(),
            file_bytes,
        })
    }

    pub(super) fn write(&mut self, write: RunAction, entry: FileEntry) {
        self.file_bytes = entry.file_bytes;
        let write = SavedAction::Known(write);
        match self.actions.last_mut() {
            Some(last) if entry.replaces_last => *last = write,
            _ => self.append(write),
        }
    }

    fn last_write(&self) -> Option<&RunAction> {
        match self.actions.last() {
            Some(SavedAction::Known(action @ RunAction::FileWrite { .. })) => Some(action),
            _ => None,
        }
    }

    pub(super) fn actions(&self) -> &[SavedAction] {
        &self.actions
    }

    /// Pas d'horloge de l'action qui commence. Une action finalement refusée n'avance donc pas l'heure des
    /// suivantes.
    pub(super) fn next_clock_step(&self) -> u64 {
        self.clock_steps + 1
    }

    /// Pas d'horloge de la dernière action.
    pub(super) fn last_clock_step(&self) -> u64 {
        self.clock_steps
    }
}

fn is_same_file(one: &RunAction, other: &RunAction) -> bool {
    match (one, other) {
        (RunAction::FileWrite { path: one, .. }, RunAction::FileWrite { path: other, .. }) => {
            one == other
        }
        _ => false,
    }
}
