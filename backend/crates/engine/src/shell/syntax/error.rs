use thiserror::Error;

use super::parser::MAX_LOOP_NESTING;
use super::script_reader::MAX_LINE_LENGTH;
use crate::shell::limit::LimitExceeded;

/// Texte que le shell ne peut pas lire : message de bash, ou refus de ce qui n'est pas simulé.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(crate) enum SyntaxError {
    #[error("bash: unexpected EOF while looking for matching `{0}'")]
    Unclosed(char),
    #[error("bash: syntax error near unexpected token `{0}'")]
    UnexpectedToken(String),
    #[error("bash: syntax error: unexpected end of file")]
    UnexpectedEnd,
    #[error("bash: `{0}': not a valid identifier")]
    InvalidIdentifier(String),
    #[error(transparent)]
    TooNested(LimitExceeded),
    #[error("(CyberLab) boucles for imbriquées limitées à {}.", MAX_LOOP_NESTING)]
    TooManyLoops,
    #[error("(CyberLab) ligne limitée à {} caractères", MAX_LINE_LENGTH)]
    LineTooLong,
    #[error("(CyberLab) l'opérateur « {0} » n'est pas simulé.")]
    UnsupportedOperator(String),
    #[error("(CyberLab) le mot-clé « {0} » n'est pas simulé.")]
    UnsupportedKeyword(String),
    #[error("(CyberLab) les descripteurs de fichier autres que 0, 1 et 2 ne sont pas simulés.")]
    UnsupportedDescriptor,
    #[error("(CyberLab) les tâches de fond (&) ne sont pas simulées")]
    Background,
    #[error("(CyberLab) les sous-shells « ( … ) » ne sont pas simulés.")]
    Subshell,
    #[error("(CyberLab) les fonctions ne sont pas simulées.")]
    Function,
}
