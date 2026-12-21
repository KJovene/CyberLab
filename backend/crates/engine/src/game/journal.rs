use super::SavedAction;

/// Actions de la partie, dans l'ordre : ce qui est sauvegardé, et de quoi la rejouer.
#[derive(Debug, Default)]
pub(super) struct Journal {
    actions: Vec<SavedAction>,
    /// Actions qui ont avancé l'horloge.
    clock_steps: u64,
}

impl Journal {
    pub(super) fn append(&mut self, action: SavedAction) {
        self.clock_steps += u64::from(action.advances_clock());
        self.actions.push(action);
    }

    pub(super) fn actions(&self) -> &[SavedAction] {
        &self.actions
    }

    /// Pas d'horloge de l'action qui commence. Une action finalement refusée n'avance donc pas l'heure des
    /// suivantes.
    pub(super) fn next_clock_step(&self) -> u64 {
        self.clock_steps + 1
    }
}
