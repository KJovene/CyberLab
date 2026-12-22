use thiserror::Error;

use super::expansion::ArithmeticError;
use super::syntax::SyntaxError;
use crate::events::FULL_LOG_MESSAGE;
use crate::limits::{Interruption, LimitExceeded, work_notice};
use crate::world::Signal;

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
    /// Le travail de la ligne est épuisé par ce qu'elle lit : comme une limite.
    #[error("{}", work_notice("bash"))]
    WorkExhausted,
    /// Commande non simulée qui changerait le déroulement d'un script : seul ce script s'arrête. Le message dit déjà où.
    #[error("{0}")]
    ScriptStopped(String),
    /// Commande que ce moteur ne sait pas encore exécuter : il le dit, plutôt que de donner un résultat approché. Toute la
    /// ligne s'arrête, quel que soit l'endroit.
    #[error("{}", Interruption::Unported(.0))]
    Unported(&'static str),
    /// `exit` : le sous-shell ou le script s'arrête, avec ce code, ou la ligne s'il n'y en a pas.
    #[error("exit {0}")]
    Exit(u8),
    /// Le shell de la ligne a été tué : toute la ligne s'arrête, et le terminal affiche ce que le signal a fait.
    #[error("{}", .0.description())]
    ShellKilled(Signal),
}

impl Stop {
    /// Code de la ligne qui s'arrête ainsi.
    pub(super) fn status(&self) -> u8 {
        match self {
            Self::Expansion { status, .. } | Self::Exit(status) => *status,
            Self::ShellKilled(signal) => signal.death_status(),
            _ => 1,
        }
    }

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
            Interruption::WorkExhausted => Self::WorkExhausted,
            Interruption::Unported(command) => Self::Unported(command),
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
