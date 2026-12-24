use super::{Session, ShellStack, ShellState};
use crate::shell::SharedText;

/// La session telle qu'elle était avant une ligne : [`Session::go_back`] la rend si la ligne est annulée.
pub(crate) struct SessionStart {
    /// Avec ses propres variables : celles du shell se changent sur place tant que personne ne les partage, et une
    /// copie partagée ferait payer à la ligne de les recopier.
    shell: ShellState,
    /// Valeurs dont le shell n'avait pas encore cherché les blancs et les jokers. Le chercher ne se compte qu'une fois : la
    /// ligne annulée ne doit pas l'épargner aux suivantes.
    unread: Vec<SharedText>,
    stack: ShellStack,
    /// Lignes de l'historique.
    lines: usize,
}

#[cfg(test)]
impl SessionStart {
    /// Tout ce qu'elle garde, écrit pour être comparé.
    pub(crate) fn picture(&self) -> String {
        let Self {
            shell,
            unread,
            stack,
            lines,
        } = self;
        let waiting = stack.waiting.iter();
        let waiting: Vec<_> = waiting.map(|w| (&w.shell, &w.authentications)).collect();
        let program = stack.program.as_ref();
        let program = program.map(|program| (program.mode.prompt(), &program.credentials));
        let (depths, authentications) = (&stack.depths, &stack.authentications);
        format!(
            "{shell:?} {unread:?} {lines} {waiting:?} {program:?} {depths:?} {authentications:?}"
        )
    }
}

impl Session {
    /// Copie de la session, sans le texte des variables ni celui de l'historique.
    pub(crate) fn before_line(&self) -> SessionStart {
        let texts = self.shell.environment().texts();
        SessionStart {
            shell: self.shell.separate(),
            unread: texts.filter(|text| text.unread() > 0).cloned().collect(),
            stack: self.stack.clone(),
            lines: self.history.entries().len(),
        }
    }

    /// Rend la session d'avant la ligne.
    pub(crate) fn go_back(&mut self, start: SessionStart) {
        start.unread.iter().for_each(SharedText::forget_marks);
        self.shell = start.shell;
        self.stack = start.stack;
        self.history.forget_after(start.lines);
    }
}
