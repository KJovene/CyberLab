//! En-têtes de sécurité de toutes les réponses, et refus des requêtes venues d'un autre site.

use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{HeaderName, HeaderValue, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::config::PublicUrl;
use crate::errors::ApiError;

const HEADERS: [(HeaderName, HeaderValue); 7] = [
    (
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    ),
    (
        header::REFERRER_POLICY,
        HeaderValue::from_static("same-origin"),
    ),
    (header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY")),
    (
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("frame-ancestors 'none'"),
    ),
    // Isolation du navigateur, nécessaire à la mémoire partagée des scripts Python et JavaScript.
    (
        HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin"),
    ),
    (
        HeaderName::from_static("cross-origin-embedder-policy"),
        HeaderValue::from_static("require-corp"),
    ),
    // Les réponses de l'API sont propres au joueur et changent à chaque action.
    (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
];

/// HTTPS seulement, pendant un an. Sans `includeSubDomains` : les autres sous-domaines ne dépendent pas de ce site.
const HSTS: HeaderValue = HeaderValue::from_static("max-age=31536000");

pub async fn add_headers(
    State(public_url): State<Arc<PublicUrl>>,
    request: Request,
    next: Next,
) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.extend(HEADERS);
    if public_url.is_secure() {
        headers.insert(header::STRICT_TRANSPORT_SECURITY, HSTS);
    }
    response
}

/// Refuse une modification demandée par la page d'un autre site. Un client sans en-tête `Origin` n'est pas un
/// navigateur qui agirait à l'insu du joueur : il est accepté.
pub async fn check_origin(
    State(public_url): State<Arc<PublicUrl>>,
    request: Request,
    next: Next,
) -> Response {
    let mut origins = request.headers().get_all(header::ORIGIN).iter();
    let is_same_site = origins.all(|origin| origin == public_url.origin());
    if request.method().is_safe() || is_same_site {
        next.run(request).await
    } else {
        ApiError::ForeignOrigin.into_response()
    }
}
