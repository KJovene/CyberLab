use thiserror::Error;

use crate::shell::limit::LimitExceeded;

/// Expression `$((…))` refusée : message de bash, ou refus de ce qui n'est pas simulé.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(crate) enum ArithmeticError {
    /// `token` : fin de l'expression à partir de l'endroit fautif.
    #[error("bash: {expression}: {problem} (error token is \"{token}\")")]
    Invalid {
        expression: String,
        problem: Problem,
        token: String,
    },
    #[error("bash: {0}: expression recursion level exceeded")]
    TooManyReferences(String),
    #[error("bash: (CyberLab) les bases « b#n » de $((…)) ne sont pas simulées")]
    UnsupportedBase,
    #[error(
        "bash: (CyberLab) les affectations dans $((…)) ne sont pas simulées : écris plutôt i=$((i+1))"
    )]
    UnsupportedAssignment,
    /// Contrairement aux autres erreurs, une limite arrête toute la ligne tapée.
    #[error(transparent)]
    Limit(#[from] LimitExceeded),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub(crate) enum Problem {
    #[error("syntax error: invalid arithmetic operator")]
    InvalidOperator,
    #[error("syntax error: operand expected")]
    OperandExpected,
    #[error("syntax error in expression")]
    UnexpectedToken,
    #[error("expected `:' for conditional expression")]
    ColonExpected,
    #[error("missing `)'")]
    ParenthesisExpected,
    #[error("value too great for base")]
    InvalidDigit,
    #[error("division by 0")]
    DivisionByZero,
    #[error("exponent less than 0")]
    NegativeExponent,
}

impl Problem {
    /// Erreur dans `expression`, dont l'endroit fautif commence à l'octet `position`.
    pub(super) fn at(self, position: usize, expression: &str) -> ArithmeticError {
        ArithmeticError::Invalid {
            expression: expression.to_owned(),
            problem: self,
            token: expression[position..].to_owned(),
        }
    }
}
