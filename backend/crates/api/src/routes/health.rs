use axum::Json;

use crate::dto::HealthResponse;

/// Contrôle de santé de Docker : ni session, ni base.
pub async fn check() -> Json<HealthResponse> {
    Json(HealthResponse { ok: true })
}
