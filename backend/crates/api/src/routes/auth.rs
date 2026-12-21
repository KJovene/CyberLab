use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::{Extension, Json};
use cyberlab_application::domain::User;

use crate::body::JsonBody;
use crate::composition::UseCases;
use crate::dto::{LoginRequest, SessionResponse};
use crate::errors::ApiError;

const MAX_LOGIN_BYTES: usize = 16 * 1024;

type SetCookie = [(HeaderName, HeaderValue); 1];

pub async fn log_in(
    State(use_cases): State<Arc<UseCases>>,
    request: Request,
) -> Result<(SetCookie, Json<SessionResponse>), ApiError> {
    let body = JsonBody::read(request, MAX_LOGIN_BYTES).await?;
    let body = body.parse().map_err(|_| ApiError::InvalidJson)?;
    let LoginRequest { email, password } =
        serde_json::from_value(body).map_err(|_| ApiError::InvalidLogin)?;
    let opened = use_cases.login.execute(&email, &password).await?;
    let cookie = use_cases.cookie.keep(&opened.token)?;
    Ok(([(header::SET_COOKIE, cookie)], Json(opened.user.into())))
}

/// Réussit aussi sans session : le joueur voulait être déconnecté, il l'est.
pub async fn log_out(
    State(use_cases): State<Arc<UseCases>>,
    headers: HeaderMap,
) -> Result<(StatusCode, SetCookie), ApiError> {
    if let Some(token) = use_cases.cookie.read(&headers) {
        use_cases.logout.execute(&token).await?;
    }
    let cookie = use_cases.cookie.clear()?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]))
}

pub async fn session(Extension(user): Extension<User>) -> Json<SessionResponse> {
    Json(user.into())
}
