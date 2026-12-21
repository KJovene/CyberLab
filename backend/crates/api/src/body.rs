use std::error::Error;

use axum::body::to_bytes;
use axum::extract::Request;
use axum::http::{HeaderMap, header};
use cyberlab_application::domain::lenient_json::{self, JsonError};
use http_body_util::LengthLimitError;
use serde_json::Value;

use crate::errors::ApiError;

/// Corps JSON d'une requête, lu en entier.
pub struct JsonBody(String);

impl JsonBody {
    /// Le type `application/json` est exigé : un formulaire d'un autre site ne peut pas l'envoyer. La lecture
    /// s'arrête à `max_bytes`, que la taille soit annoncée ou non.
    pub async fn read(request: Request, max_bytes: usize) -> Result<Self, ApiError> {
        if !is_json(request.headers()) {
            return Err(ApiError::NotJson);
        }
        if declared_length(request.headers()).is_some_and(|length| length > max_bytes as u64) {
            return Err(ApiError::BodyTooLarge);
        }
        let bytes = to_bytes(request.into_body(), max_bytes)
            .await
            .map_err(|error| {
                if error
                    .source()
                    .is_some_and(|source| source.is::<LengthLimitError>())
                {
                    ApiError::BodyTooLarge
                } else {
                    ApiError::UnreadableBody
                }
            })?;
        Ok(Self(String::from_utf8_lossy(&bytes).into_owned()))
    }

    pub fn parse(&self) -> Result<Value, JsonError> {
        // Marque d'ordre des octets, que certains clients ajoutent.
        let text = self.0.strip_prefix('\u{FEFF}').unwrap_or(&self.0);
        lenient_json::parse(text)
    }
}

fn is_json(headers: &HeaderMap) -> bool {
    let content_type = headers.get(header::CONTENT_TYPE);
    let content_type = content_type.and_then(|value| value.to_str().ok());
    let media_type = content_type.and_then(|value| value.split(';').next());
    media_type.is_some_and(|value| value.trim().eq_ignore_ascii_case("application/json"))
}

fn declared_length(headers: &HeaderMap) -> Option<u64> {
    let length = headers.get(header::CONTENT_LENGTH)?;
    length.to_str().ok()?.parse().ok()
}
