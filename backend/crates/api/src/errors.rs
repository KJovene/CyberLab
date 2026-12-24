use std::borrow::Cow;

use axum::Json;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use cyberlab_application::ports::TechnicalError;
use cyberlab_application::use_cases::{LoginError, RunError, SaveRunError};
use cyberlab_engine::game::RunAction;
use cyberlab_infrastructure::LaneError;

use crate::dto::{ErrorCode, ErrorResponse};

/// Délai suggéré avant un nouvel essai, en secondes.
const BUSY_RETRY_AFTER: HeaderValue = HeaderValue::from_static("2");

/// Refus d'une requête : un statut HTTP et un message pour le joueur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiError {
    LoginRequired,
    WrongCredentials,
    ForeignOrigin,
    UnknownAddress,
    WrongMethod,
    UnknownMission,
    NotJson,
    BodyTooLarge,
    UnreadableBody,
    /// Corps qui n'arrive pas dans le temps permis. Distinct d'une requête mal formée : le client peut réessayer.
    BodyTimeout,
    InvalidJson,
    InvalidLogin,
    ActionsNotAList,
    InvalidStartDate,
    TooManyActions,
    InvalidActions,
    AlreadySaving,
    Restarted,
    OtherPlayer,
    TooCostly,
    Busy,
    Internal,
}

impl ApiError {
    fn status(self) -> StatusCode {
        match self {
            Self::UnreadableBody
            | Self::InvalidJson
            | Self::InvalidLogin
            | Self::ActionsNotAList
            | Self::InvalidStartDate
            | Self::InvalidActions => StatusCode::BAD_REQUEST,
            Self::BodyTimeout => StatusCode::REQUEST_TIMEOUT,
            Self::LoginRequired | Self::WrongCredentials => StatusCode::UNAUTHORIZED,
            Self::ForeignOrigin => StatusCode::FORBIDDEN,
            Self::UnknownAddress | Self::UnknownMission => StatusCode::NOT_FOUND,
            Self::WrongMethod => StatusCode::METHOD_NOT_ALLOWED,
            Self::Restarted | Self::OtherPlayer => StatusCode::CONFLICT,
            Self::BodyTooLarge | Self::TooManyActions => StatusCode::PAYLOAD_TOO_LARGE,
            Self::NotJson => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::TooCostly => StatusCode::UNPROCESSABLE_ENTITY,
            Self::AlreadySaving => StatusCode::TOO_MANY_REQUESTS,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
            Self::Busy => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    fn message(self) -> Cow<'static, str> {
        let message = match self {
            Self::LoginRequired => "Connexion requise.",
            Self::WrongCredentials => "E-mail ou mot de passe incorrect.",
            Self::ForeignOrigin => "Requête refusée : elle vient d'un autre site.",
            Self::UnknownAddress => "Adresse introuvable.",
            Self::WrongMethod => "Méthode non autorisée.",
            Self::UnknownMission => "Mission introuvable.",
            Self::NotJson => "Type de contenu non pris en charge (application/json attendu).",
            Self::BodyTooLarge => "Requête trop volumineuse.",
            Self::UnreadableBody | Self::BodyTimeout => "Requête interrompue ou illisible.",
            Self::InvalidJson => "Corps de requête invalide (JSON attendu).",
            Self::InvalidLogin => "Saisis ton e-mail et ton mot de passe.",
            Self::ActionsNotAList => "Le champ « actions » doit être une liste.",
            Self::InvalidStartDate => "Le champ « startedAt » doit être une date ISO 8601.",
            Self::TooManyActions => "Trop d'actions (2000 au maximum).",
            Self::InvalidActions => {
                let longest = RunAction::MAX_LINE_LENGTH;
                return format!("Actions invalides (commande de {longest} caractères au maximum).")
                    .into();
            }
            Self::AlreadySaving => "Une sauvegarde est déjà en cours.",
            Self::Restarted => "Cette partie a été recommencée entre-temps.",
            Self::OtherPlayer => "Tu es connecté avec un autre compte.",
            Self::TooCostly => "Cette partie est trop lourde à vérifier.",
            Self::Busy => "Le serveur est occupé, réessaie dans un instant.",
            Self::Internal => "Erreur interne, réessaie dans un instant.",
        };
        message.into()
    }

    fn code(self) -> Option<ErrorCode> {
        match self {
            Self::Restarted => Some(ErrorCode::Restarted),
            Self::OtherPlayer => Some(ErrorCode::OtherPlayer),
            _ => None,
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = ErrorResponse {
            error: self.message(),
            code: self.code(),
        };
        let mut response = (self.status(), Json(body)).into_response();
        if self == Self::Busy {
            let headers = response.headers_mut();
            headers.insert(header::RETRY_AFTER, BUSY_RETRY_AFTER);
        }
        response
    }
}

/// Le détail d'une panne va dans le journal du serveur, jamais dans la réponse.
impl From<TechnicalError> for ApiError {
    fn from(error: TechnicalError) -> Self {
        eprintln!("[cyberlab] Erreur interne : {error}");
        Self::Internal
    }
}

impl From<LoginError> for ApiError {
    fn from(error: LoginError) -> Self {
        match error {
            LoginError::WrongCredentials => Self::WrongCredentials,
            LoginError::Busy => Self::Busy,
            LoginError::Technical(error) => error.into(),
        }
    }
}

impl From<RunError> for ApiError {
    fn from(error: RunError) -> Self {
        match error {
            RunError::UnknownMission => Self::UnknownMission,
            RunError::Technical(error) => error.into(),
        }
    }
}

impl From<SaveRunError> for ApiError {
    fn from(error: SaveRunError) -> Self {
        match error {
            SaveRunError::UnknownMission => Self::UnknownMission,
            SaveRunError::AlreadySaving => Self::AlreadySaving,
            SaveRunError::Restarted => Self::Restarted,
            // Un nouvel essai échouerait de même : le navigateur ne doit pas recommencer sans fin.
            SaveRunError::TooCostly | SaveRunError::Crashed => Self::TooCostly,
            SaveRunError::Busy => Self::Busy,
            SaveRunError::Technical(error) => error.into(),
        }
    }
}

impl From<LaneError> for ApiError {
    fn from(error: LaneError) -> Self {
        match error {
            LaneError::Busy => Self::Busy,
            LaneError::Crashed => TechnicalError::new("lecture d'une requête", error).into(),
        }
    }
}
