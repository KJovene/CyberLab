use std::sync::Arc;

use axum::extract::rejection::PathRejection;
use axum::extract::{Path, Request, State};
use axum::http::StatusCode;
use axum::{Extension, Json};
use cyberlab_application::domain::journal::RunJournal;
use cyberlab_application::domain::{RunKey, User};
use cyberlab_application::ports::TechnicalError;
use cyberlab_application::use_cases::SaveRunError;

use crate::composition::AppState;
use crate::dto::{SavedRunResponse, StoredRunResponse};
use crate::errors::ApiError;
use crate::received_run::ReceivedRun;

type MissionId = Result<Path<String>, PathRejection>;

/// Partie enregistrée du joueur, ou `null`.
pub async fn load(
    State(app): State<Arc<AppState>>,
    Extension(user): Extension<User>,
    mission_id: MissionId,
) -> Result<Json<Option<StoredRunResponse>>, ApiError> {
    let key = run_key(user, mission_id)?;
    let run = app.load_run.execute(&key).await?;
    Ok(Json(run.map(StoredRunResponse::from)))
}

/// Rejoue la partie envoyée et l'enregistre. Seules les actions comptent.
pub async fn save(
    State(app): State<Arc<AppState>>,
    Extension(user): Extension<User>,
    mission_id: MissionId,
    request: Request,
) -> Result<Json<SavedRunResponse>, ApiError> {
    let key = run_key(user, mission_id)?;
    let pending = app.save_run.begin(key.clone())?;
    let ReceivedRun {
        journal,
        started_at,
    } = app
        .bodies
        .read_large(request, RunJournal::MAX_JSON_BYTES, ReceivedRun::read)
        .await?;
    let action_count = journal.len();
    // Dans sa propre tâche : un joueur qui ferme son onglet n'interrompt pas la sauvegarde, et ne peut pas en
    // relancer une autre avant la fin du rejeu.
    let state = app.clone();
    let saving = app.saves.spawn(async move {
        let save_run = &state.save_run;
        save_run.execute(pending, journal, started_at).await
    });
    let saved = saving
        .await
        .map_err(|error| TechnicalError::new("sauvegarde d'une partie", error))?;
    if let Err(SaveRunError::Crashed) = &saved {
        // Sans le texte des actions : il appartient au joueur.
        eprintln!(
            "[cyberlab] Le moteur s'est arrêté pendant un rejeu (mission {}, utilisateur {}, {action_count} actions).",
            key.mission_id, key.user_id
        );
    }
    Ok(Json(saved?.into()))
}

/// « Recommencer » : efface la partie, garde la progression.
pub async fn reset(
    State(app): State<Arc<AppState>>,
    Extension(user): Extension<User>,
    mission_id: MissionId,
) -> Result<StatusCode, ApiError> {
    let key = run_key(user, mission_id)?;
    app.reset_run.execute(&key).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn run_key(user: User, mission_id: MissionId) -> Result<RunKey, ApiError> {
    let Path(mission_id) = mission_id.map_err(|_| ApiError::UnknownMission)?;
    Ok(RunKey {
        user_id: user.id,
        mission_id,
    })
}
