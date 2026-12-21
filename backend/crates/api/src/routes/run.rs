use std::sync::Arc;

use axum::extract::rejection::PathRejection;
use axum::extract::{Path, Request, State};
use axum::http::StatusCode;
use axum::{Extension, Json};
use cyberlab_application::domain::journal::{JournalError, RunJournal};
use cyberlab_application::domain::lenient_json::JsonError;
use cyberlab_application::domain::{RunKey, Timestamp, User};
use cyberlab_application::ports::TechnicalError;
use cyberlab_engine::game::SavedAction;
use serde_json::Value;

use crate::body::JsonBody;
use crate::composition::UseCases;
use crate::dto::{SaveRunRequest, SavedRunResponse, StoredRunResponse};
use crate::errors::ApiError;

type MissionId = Result<Path<String>, PathRejection>;

/// Partie enregistrée du joueur, ou `null`.
pub async fn load(
    State(use_cases): State<Arc<UseCases>>,
    Extension(user): Extension<User>,
    mission_id: MissionId,
) -> Result<Json<Option<StoredRunResponse>>, ApiError> {
    let key = run_key(user, mission_id)?;
    let run = use_cases.load_run.execute(&key).await?;
    Ok(Json(run.map(StoredRunResponse::from)))
}

/// Rejoue la partie envoyée et l'enregistre. Seules les actions comptent.
pub async fn save(
    State(use_cases): State<Arc<UseCases>>,
    Extension(user): Extension<User>,
    mission_id: MissionId,
    request: Request,
) -> Result<Json<SavedRunResponse>, ApiError> {
    let pending = use_cases.save_run.begin(run_key(user, mission_id)?)?;
    let body = JsonBody::read(request, RunJournal::MAX_JSON_BYTES).await?;
    let request = SaveRunRequest::read(body)?;
    let started_at = match &request.started_at {
        Some(date) => Some(Timestamp::parse_iso(date).ok_or(ApiError::InvalidStartDate)?),
        None => None,
    };
    let journal = RunJournal::new(request.actions).map_err(|error| match error {
        JournalError::TooManyActions => ApiError::TooManyActions,
        JournalError::InvalidAction => ApiError::InvalidActions,
    })?;
    // Dans sa propre tâche : un joueur qui ferme son onglet n'interrompt pas la sauvegarde, et ne peut pas en
    // relancer une autre avant la fin du rejeu.
    let saving = tokio::spawn(async move {
        let save_run = &use_cases.save_run;
        save_run.execute(pending, journal, started_at).await
    });
    let saved = saving
        .await
        .map_err(|error| TechnicalError::new("sauvegarde d'une partie", error))??;
    Ok(Json(saved.into()))
}

/// « Recommencer » : efface la partie, garde la progression.
pub async fn reset(
    State(use_cases): State<Arc<UseCases>>,
    Extension(user): Extension<User>,
    mission_id: MissionId,
) -> Result<StatusCode, ApiError> {
    let key = run_key(user, mission_id)?;
    use_cases.reset_run.execute(&key).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn run_key(user: User, mission_id: MissionId) -> Result<RunKey, ApiError> {
    let Path(mission_id) = mission_id.map_err(|_| ApiError::UnknownMission)?;
    Ok(RunKey {
        user_id: user.id,
        mission_id,
    })
}

impl SaveRunRequest {
    fn read(body: JsonBody) -> Result<Self, ApiError> {
        let mut body = body.parse().map_err(|error| match error {
            JsonError::Malformed => ApiError::InvalidJson,
            // Seule une action inconnue peut être aussi imbriquée.
            JsonError::TooDeep => ApiError::InvalidActions,
        })?;
        let Some(Value::Array(actions)) = body.get_mut("actions").map(Value::take) else {
            return Err(ApiError::ActionsNotAList);
        };
        let started_at = match body.get_mut("startedAt").map(Value::take) {
            None => None,
            Some(Value::String(date)) => Some(date),
            Some(_) => return Err(ApiError::InvalidStartDate),
        };
        Ok(Self {
            actions: actions.into_iter().map(SavedAction::from).collect(),
            started_at,
        })
    }
}
