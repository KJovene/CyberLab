use std::sync::Arc;

use axum::extract::State;
use axum::{Extension, Json};
use cyberlab_application::domain::User;

use crate::composition::AppState;
use crate::dto::MissionsResponse;
use crate::errors::ApiError;

pub async fn list(
    State(app): State<Arc<AppState>>,
    Extension(user): Extension<User>,
) -> Result<Json<MissionsResponse>, ApiError> {
    let dashboard = app.list_missions.execute(&user.id).await?;
    Ok(Json(dashboard.into()))
}
