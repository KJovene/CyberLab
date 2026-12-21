use std::sync::Arc;

use axum::extract::State;
use axum::{Extension, Json};
use cyberlab_application::domain::User;

use crate::composition::UseCases;
use crate::dto::MissionsResponse;
use crate::errors::ApiError;

pub async fn list(
    State(use_cases): State<Arc<UseCases>>,
    Extension(user): Extension<User>,
) -> Result<Json<MissionsResponse>, ApiError> {
    let dashboard = use_cases.list_missions.execute(&user.id).await?;
    Ok(Json(dashboard.into()))
}
