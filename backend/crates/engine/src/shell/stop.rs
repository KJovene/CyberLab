use thiserror::Error;

use super::expansion::ArithmeticError;
use super::syntax::SyntaxError;
use crate::events::FULL_LOG_MESSAGE;
use crate::limits::{Interruption, LimitExceeded, work_notice};

/// Ce qui arrête plus que la commande en cours. Il remonte par `?` ; chaque niveau (sous-shell, script, ligne tapée)
/// retient ce qui le concerne et laisse passer le reste.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(crate) enum Stop {
    /// Le temps du rejeu est écoulé : la partie elle-même s'arrête.
    #[error("{}", Interruption::Budget)]
    BudgetExhausted,
    /// Toute la ligne s'arrête, sous-shells compris.
    #[error(transparent)]
    Limit(LimitExceeded),
    /// Le journal des événements s'est rempli : comme une limite.
    #[error("{FULL_LOG_MESSAGE}")]
    FullLog,
    /// Mot impossible à développer : seul le sous-shell ou le script s'arrête, ou la ligne s'il n'y en a pas.
    #[error("{message}")]
    Expansion { message: String, status: u8 },
    /// Le travail de la ligne est épuisé par la lecture de ses scripts : comme une limite.
    #[error("{}", work_notice("bash"))]
    WorkExhausted,
    /// Commande non simulée qui changerait le déroulement d'un script : seul ce script s'arrête. Le message dit déjà où.
    #[error("{0}")]
    ScriptStopped(String),
    /// Toute la ligne s'arrête, quel que soit l'endroit.
    #[error("(CyberLab) pas encore porté : {0}")]
    Unported(Unported),
}

/// Ce que ce moteur ne sait pas encore faire : il le dit, plutôt que de donner un résultat approché.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub(crate) enum Unported {
    #[error("la commande « {0} »")]
    Command(String),
    #[error("le numéro du shell ($$)")]
    ShellNumber,
}

impl Stop {
    /// Mot refusé, avec le code 1.
    pub(crate) fn expansion(message: impl Into<String>) -> Self {
        Self::Expansion {
            message: message.into(),
            status: 1,
        }
    }
}

impl From<Interruption> for Stop {
    fn from(interruption: Interruption) -> Self {
        match interruption {
            Interruption::Budget => Self::BudgetExhausted,
            Interruption::Limit(limit) => Self::Limit(limit),
        }
    }
}

impl From<LimitExceeded> for Stop {
    fn from(limit: LimitExceeded) -> Self {
        Self::Limit(limit)
    }
}

impl From<ArithmeticError> for Stop {
    fn from(error: ArithmeticError) -> Self {
        match error {
            ArithmeticError::Limit(limit) => Self::Limit(limit),
            _ => Self::expansion(error.to_string()),
        }
    }
}

/// Texte illisible trouvé en développant un mot : `$(…)`, `${X:-…}`.
impl From<SyntaxError> for Stop {
    fn from(error: SyntaxError) -> Self {
        Self::Expansion {
            message: error.to_string(),
            status: 2,
        }
    }
}

impl From<Unported> for Stop {
    fn from(unported: Unported) -> Self {
        Self::Unported(unported)
    }
}
