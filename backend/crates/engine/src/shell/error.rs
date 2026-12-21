use thiserror::Error;

use super::output::{ExecOutput, Screen};

/// Ligne refusée avant d'être exécutée.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(super) enum LineError {
    #[error("bash: unexpected EOF while looking for matching `{0}'")]
    UnclosedQuote(char),
    #[error("bash: (CyberLab) nombre de mots d'une commande limité à {0}")]
    TooManyWords(usize),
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
        let message = error.to_string();
        match error {
            LineError::UnclosedQuote(_) => Self::refusal(message, 2),
            LineError::Unported(_) => Self::refusal(message, 1),
            // La ligne est comprise : bash l'abandonne au moment de lancer la commande.
            LineError::TooManyWords(_) => {
                let mut screen = Screen::default();
                screen.print_error(&message);
                screen.into_output(1)
            }
        }
    }
}
