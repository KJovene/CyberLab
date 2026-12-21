use std::collections::BTreeMap;

use async_trait::async_trait;

use super::TechnicalError;
use crate::domain::{MissionRecord, UserId};

/// Avancement d'un joueur sur toutes les missions.
#[async_trait]
pub trait ProgressRepository: Send + Sync {
    /// Par identifiant de mission ; une mission jamais commencée est absente.
    async fn records(
        &self,
        user_id: &UserId,
    ) -> Result<BTreeMap<String, MissionRecord>, TechnicalError>;
}
