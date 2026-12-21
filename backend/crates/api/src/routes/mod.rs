//! Une route par fichier : lire la requête, appeler le cas d'usage, écrire la réponse.

mod auth;
mod health;
mod missions;
mod run;

use std::sync::Arc;

use axum::Router;
use axum::middleware::{from_fn, from_fn_with_state};
use axum::routing::{get, post, put};

use crate::composition::AppState;
use crate::config::PublicUrl;
use crate::errors::ApiError;
use crate::security;
use crate::session;

pub fn router(app: Arc<AppState>, public_url: Arc<PublicUrl>) -> Router {
    let read_only = Router::new()
        .route("/api/session", get(auth::session))
        .route("/api/missions", get(missions::list))
        .route_layer(from_fn_with_state(app.clone(), session::require));
    let renewing = Router::new()
        .route(
            "/api/missions/{id}/run",
            put(run::save)
                .delete(run::reset)
                .route_layer(from_fn(session::check_player))
                .get(run::load),
        )
        .route_layer(from_fn_with_state(app.clone(), session::require_and_renew));
    Router::new()
        .route("/api/health", get(health::check))
        .route("/api/auth/connexion", post(auth::log_in))
        .route("/api/auth/deconnexion", post(auth::log_out))
        .merge(read_only)
        .merge(renewing)
        .fallback(async || ApiError::UnknownAddress)
        .method_not_allowed_fallback(async || ApiError::WrongMethod)
        .layer(from_fn_with_state(
            public_url.clone(),
            security::check_origin,
        ))
        .layer(from_fn_with_state(public_url, security::add_headers))
        .with_state(app)
}
