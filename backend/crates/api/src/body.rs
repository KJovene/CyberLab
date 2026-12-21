use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderMap, header};
use cyberlab_application::domain::lenient_json;
use cyberlab_infrastructure::BlockingLane;
use http_body_util::BodyExt;
use serde_json::Value;
use tokio::time::timeout;

use crate::errors::ApiError;

/// Lectures simultanées de parties, chacune sur un cœur ; les suivantes attendent un peu, puis sont refusées.
const CONCURRENT_READS: usize = 2;
const QUEUED_READS: usize = 16;
const MAX_WAIT: Duration = Duration::from_secs(15);

/// Reçoit le corps JSON des requêtes, dans une taille et un temps limités.
#[derive(Clone)]
pub struct BodyReader {
    time_limit: Duration,
    lane: Arc<BlockingLane>,
}

impl BodyReader {
    /// `time_limit` : temps accordé à l'envoi d'un corps entier.
    pub fn new(time_limit: Duration) -> Self {
        Self {
            time_limit,
            lane: Arc::new(BlockingLane::new(CONCURRENT_READS, QUEUED_READS, MAX_WAIT)),
        }
    }

    /// Texte du corps. Le type `application/json` est exigé : un formulaire d'un autre site ne peut pas l'envoyer. La
    /// réception s'arrête à `max_bytes`, que la taille soit annoncée ou non.
    pub async fn receive(&self, request: Request, max_bytes: usize) -> Result<String, ApiError> {
        if !is_json(request.headers()) {
            return Err(ApiError::NotJson);
        }
        if declared_length(request.headers()).is_some_and(|length| length > max_bytes as u64) {
            return Err(ApiError::BodyTooLarge);
        }
        let received = timeout(self.time_limit, collect(request.into_body(), max_bytes)).await;
        let bytes = received.map_err(|_| ApiError::BodyTimeout)??;
        let mut text = String::from_utf8(bytes)
            .unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned());
        // Marque d'ordre des octets, que certains clients ajoutent.
        if text.starts_with('\u{FEFF}') {
            text.remove(0);
        }
        Ok(text)
    }

    /// Petit corps, lu en entier.
    pub async fn read_small(&self, request: Request, max_bytes: usize) -> Result<Value, ApiError> {
        let text = self.receive(request, max_bytes).await?;
        lenient_json::parse(&text).map_err(|_| ApiError::InvalidJson)
    }

    /// Corps qui peut être gros : `read` tourne à l'écart des fils qui répondent aux requêtes.
    pub async fn read_large<T: Send + 'static>(
        &self,
        request: Request,
        max_bytes: usize,
        read: impl FnOnce(&str) -> Result<T, ApiError> + Send + 'static,
    ) -> Result<T, ApiError> {
        let text = self.receive(request, max_bytes).await?;
        self.lane.run(move || read(&text)).await?
    }
}

/// Assemble le corps au fur et à mesure : garder chaque morceau à part coûterait bien plus que leur contenu s'ils sont
/// minuscules.
async fn collect(mut body: Body, max_bytes: usize) -> Result<Vec<u8>, ApiError> {
    let mut bytes = Vec::new();
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|_| ApiError::UnreadableBody)?;
        if let Ok(data) = frame.into_data() {
            if data.len() > max_bytes - bytes.len() {
                return Err(ApiError::BodyTooLarge);
            }
            bytes.extend_from_slice(&data);
        }
    }
    Ok(bytes)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peu_de_grosses_parties_sont_lues_a_la_fois() {
        // Chacune peut occuper une centaine de mégaoctets.
        assert_eq!((CONCURRENT_READS, QUEUED_READS), (2, 16));
        assert_eq!(MAX_WAIT, Duration::from_secs(15));
    }
}
