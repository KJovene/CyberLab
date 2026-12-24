use std::borrow::Cow;

use super::pipe_element::PipeElement;
use super::script_frame::ScriptFrame;
use crate::limits::{LimitExceeded, Nesting};
use crate::shell::expansion::Parameters;

/// `$(…)` les uns dans les autres.
const MAX_SUBSTITUTIONS: u64 = 8;
/// Scripts les uns dans les autres.
const MAX_SCRIPTS: u64 = 8;

const SUBSTITUTION_LIMIT: LimitExceeded =
    LimitExceeded::new("niveau d'imbrication des substitutions", MAX_SUBSTITUTIONS);
const SCRIPT_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication des scripts (bash, ./script, source)",
    MAX_SCRIPTS,
);

/// Où une commande s'exécute dans la ligne. Chaque niveau en donne une nouvelle à ce qu'il contient.
#[derive(Debug, Clone, Copy)]
pub(super) struct Place<'p> {
    parameters: &'p Parameters,
    is_alone_on_line: bool,
    is_in_subshell: bool,
    is_stdin_terminal: bool,
    /// Le tube dont elle est directement une commande, s'il y en a plusieurs.
    pipe: Option<PipeElement<'p>>,
    /// Script en cours, s'il y en a un.
    script: Option<&'p ScriptFrame<'p>>,
    /// Dans un `$(…)`, les messages donnent la ligne de la commande qui le contient.
    is_line_fixed: bool,
    substitutions: u64,
    scripts: u64,
    nesting: Nesting,
}

impl<'p> Place<'p> {
    /// Ligne tapée à l'invite. `has_one_command` : elle n'est faite que d'une commande simple.
    pub(super) fn at_prompt(parameters: &'p Parameters, has_one_command: bool) -> Self {
        Self {
            parameters,
            is_alone_on_line: has_one_command,
            is_in_subshell: false,
            is_stdin_terminal: true,
            pipe: None,
            script: None,
            is_line_fixed: false,
            substitutions: 0,
            scripts: 0,
            nesting: Nesting::default(),
        }
    }

    /// Commande d'un tube de plusieurs commandes ; toutes sauf la première lisent la précédente.
    pub(super) fn in_pipe(self, element: PipeElement<'p>, is_first: bool) -> Self {
        Self {
            is_in_subshell: true,
            is_stdin_terminal: self.is_stdin_terminal && is_first,
            pipe: Some(element),
            ..self
        }
    }

    /// Commande sans tube.
    pub(super) fn outside_pipe(self) -> Self {
        Self { pipe: None, ..self }
    }

    /// Commandes d'un `$(…)`. Le niveau d'exécution reste à compter, par `nested`.
    pub(super) fn in_substitution(self) -> Result<Self, LimitExceeded> {
        if self.substitutions >= MAX_SUBSTITUTIONS {
            return Err(SUBSTITUTION_LIMIT);
        }
        Ok(Self {
            is_alone_on_line: false,
            is_in_subshell: true,
            is_line_fixed: true,
            substitutions: self.substitutions + 1,
            ..self
        })
    }

    /// Corps d'une boucle, un niveau plus bas.
    pub(super) fn in_loop(self) -> Result<Self, LimitExceeded> {
        Self {
            is_alone_on_line: false,
            ..self
        }
        .nested()
    }

    pub(super) fn check_script_depth(self) -> Result<(), LimitExceeded> {
        if self.scripts >= MAX_SCRIPTS {
            return Err(SCRIPT_LIMIT);
        }
        Ok(())
    }

    /// Commandes d'un script, un niveau plus bas. Sa profondeur est déjà vérifiée, par `check_script_depth`.
    pub(super) fn in_script(
        self,
        parameters: &'p Parameters,
        script: &'p ScriptFrame<'p>,
        is_in_subshell: bool,
        is_stdin_terminal: bool,
    ) -> Result<Self, LimitExceeded> {
        Self {
            parameters,
            is_alone_on_line: false,
            is_in_subshell,
            is_stdin_terminal,
            script: Some(script),
            is_line_fixed: false,
            scripts: self.scripts + 1,
            ..self
        }
        .nested()
    }

    pub(super) fn nested(self) -> Result<Self, LimitExceeded> {
        Ok(Self {
            nesting: self.nesting.deeper()?,
            ..self
        })
    }

    /// L'entrée standard vient d'un fichier.
    pub(super) fn reading_file(self) -> Self {
        Self {
            is_stdin_terminal: false,
            ..self
        }
    }

    pub(super) fn is_in_script(self) -> bool {
        self.script.is_some()
    }

    /// Note la ligne du script où la commande qui commence est écrite.
    pub(super) fn go_to(self, line: u64) {
        if let Some(script) = self.script.filter(|_| !self.is_line_fixed) {
            script.go_to(line);
        }
    }

    /// Message du shell, avec le nom et la ligne du script qui l'affiche. Ajoute à `work` le travail de les placer.
    pub(super) fn situate<'m>(self, message: &'m str, work: &mut u64) -> Cow<'m, str> {
        self.script.map_or(Cow::Borrowed(message), |script| {
            script.situate(message, work)
        })
    }

    pub(super) fn parameters(&self) -> &'p Parameters {
        self.parameters
    }

    pub(super) fn is_alone_on_line(&self) -> bool {
        self.is_alone_on_line
    }

    pub(super) fn is_in_subshell(&self) -> bool {
        self.is_in_subshell
    }

    pub(super) fn is_stdin_terminal(&self) -> bool {
        self.is_stdin_terminal
    }

    pub(super) fn pipe(&self) -> Option<PipeElement<'p>> {
        self.pipe
    }

    pub(super) fn nesting(&self) -> Nesting {
        self.nesting
    }
}
