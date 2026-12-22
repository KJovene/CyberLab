use std::borrow::Cow;

use super::script_frame::ScriptFrame;
use crate::limits::LimitExceeded;
use crate::shell::expansion::Parameters;

/// `$(…)` les uns dans les autres.
const MAX_SUBSTITUTIONS: u64 = 8;
/// Scripts les uns dans les autres.
const MAX_SCRIPTS: u64 = 8;
/// Niveaux d'exécution de toute sorte : bien moins que ce que la pile permet, au navigateur comme sur le serveur.
const MAX_NESTING: u64 = 64;

const SUBSTITUTION_LIMIT: LimitExceeded =
    LimitExceeded::new("niveau d'imbrication des substitutions", MAX_SUBSTITUTIONS);
const SCRIPT_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication des scripts (bash, ./script, source)",
    MAX_SCRIPTS,
);
const NESTING_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec)",
    MAX_NESTING,
);

/// Où une commande s'exécute dans la ligne. Chaque niveau en donne une nouvelle à ce qu'il contient.
#[derive(Debug, Clone, Copy)]
pub(super) struct Place<'p> {
    parameters: &'p Parameters,
    is_alone_on_line: bool,
    is_in_subshell: bool,
    is_stdin_terminal: bool,
    /// Script en cours, s'il y en a un.
    script: Option<&'p ScriptFrame<'p>>,
    /// Dans un `$(…)`, les messages donnent la ligne de la commande qui le contient.
    is_line_fixed: bool,
    substitutions: u64,
    scripts: u64,
    nesting: u64,
}

impl<'p> Place<'p> {
    /// Ligne tapée à l'invite. `has_one_command` : elle n'est faite que d'une commande simple.
    pub(super) fn at_prompt(parameters: &'p Parameters, has_one_command: bool) -> Self {
        Self {
            parameters,
            is_alone_on_line: has_one_command,
            is_in_subshell: false,
            is_stdin_terminal: true,
            script: None,
            is_line_fixed: false,
            substitutions: 0,
            scripts: 0,
            nesting: 0,
        }
    }

    /// Commande d'un tube de plusieurs commandes ; toutes sauf la première lisent la précédente.
    pub(super) fn in_pipe(self, is_first: bool) -> Self {
        Self {
            is_in_subshell: true,
            is_stdin_terminal: self.is_stdin_terminal && is_first,
            ..self
        }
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
        if self.nesting >= MAX_NESTING {
            return Err(NESTING_LIMIT);
        }
        Ok(Self {
            nesting: self.nesting + 1,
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

    /// Message du shell, avec le nom et la ligne du script qui l'affiche.
    pub(super) fn situate(self, message: &str) -> Cow<'_, str> {
        self.script
            .map_or(Cow::Borrowed(message), |script| script.situate(message))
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
}
