use thiserror::Error;

use super::ExecOutput;

/// Ligne refusée avant d'être exécutée.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(super) enum LineError {
    #[error("bash: unexpected EOF while looking for matching `{0}'")]
    UnclosedQuote(char),
    #[error("(CyberLab) pas encore porté : {0}")]
    Unported(Unported),
}

/// Ce que ce moteur ne sait pas encore faire : il le dit, plutôt que de donner un résultat approché.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(super) enum Unported {
    #[error("les tubes (|)")]
    Pipe,
    #[error("les listes de commandes (;, &&, ||)")]
    CommandList,
    #[error("les tâches de fond (&)")]
    Background,
    #[error("les sous-shells ( … )")]
    Subshell,
    #[error("les redirections (<, >)")]
    Redirection,
    #[error("les variables et les substitutions ($, `…`)")]
    Expansion,
    #[error("les guillemets $'…' et $\"…\"")]
    SpecialQuotes,
    #[error("les motifs (*, ?, [ ])")]
    Pattern,
    #[error("les accolades à développer ({{a,b}}, {{1..5}})")]
    Braces,
    #[error("le tilde (~)")]
    Tilde,
    #[error("les commentaires (#)")]
    Comment,
    #[error("les affectations (NOM=valeur)")]
    Assignment,
    #[error("les retours à la ligne")]
    LineBreak,
    #[error("le rappel de l'historique (!, ^)")]
    History,
    #[error("le mot-clé « {0} »")]
    Keyword(String),
    #[error("la commande « {0} »")]
    Command(String),
    #[error("les commandes données par leur chemin (« {0} »)")]
    CommandPath(String),
}

impl From<Unported> for LineError {
    fn from(unported: Unported) -> Self {
        Self::Unported(unported)
    }
}

impl From<LineError> for ExecOutput {
    fn from(error: LineError) -> Self {
        let exit_code = match error {
            LineError::UnclosedQuote(_) => 2,
            LineError::Unported(_) => 1,
        };
        Self::refusal(error.to_string(), exit_code)
    }
}
