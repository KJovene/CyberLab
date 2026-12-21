use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::{Extension, Json};
use cyberlab_application::domain::User;

use crate::composition::AppState;
use crate::dto::{LoginRequest, SessionResponse};
use crate::errors::ApiError;

const MAX_LOGIN_BYTES: usize = 16 * 1024;

type SetCookie = [(HeaderName, HeaderValue); 1];

pub async fn log_in(
    State(app): State<Arc<AppState>>,
    request: Request,
) -> Result<(SetCookie, Json<SessionResponse>), ApiError> {
    let body = app.bodies.read_small(request, MAX_LOGIN_BYTES).await?;
    let LoginRequest { email, password } =
        serde_json::from_value(body).map_err(|_| ApiError::InvalidLogin)?;
    let opened = app.login.execute(&email, &password).await?;
    let cookie = app.cookie.keep(&opened.token)?;
    Ok(([(header::SET_COOKIE, cookie)], Json(opened.user.into())))
}

/// Réussit aussi sans session : le joueur voulait être déconnecté, il l'est.
pub async fn log_out(
    State(app): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<(StatusCode, SetCookie), ApiError> {
    for token in app.cookie.read(&headers) {
        app.logout.execute(&token).await?;
    }
    let cookie = app.cookie.clear()?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]))
}

pub async fn session(Extension(user): Extension<User>) -> Json<SessionResponse> {
    Json(user.into())
}
