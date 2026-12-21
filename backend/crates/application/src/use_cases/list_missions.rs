use std::sync::Arc;

use cyberlab_engine::game::{MissionProgress, ScoringRules};
use cyberlab_engine::mission::Mission;
use cyberlab_missions::MissionRegistry;
use cyberlab_missions::catalogue::MissionCard;

use crate::domain::{MissionRecord, RankPosition, RunScore, Timestamp, UserId};
use crate::ports::{ProgressRepository, TechnicalError};

/// Présente le catalogue avec l'avancement d'un joueur.
pub struct ListMissions {
    missions: &'static MissionRegistry,
    progress: Arc<dyn ProgressRepository>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Dashboard {
    pub missions: Vec<MissionOverview>,
    pub total_xp: u32,
    /// XP de toutes les missions, faites sans indice et par tous les chemins.
    pub max_xp: u32,
    pub rank: RankPosition,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MissionOverview {
    pub id: &'static str,
    /// Place dans le catalogue, à partir de 0.
    pub order: u32,
    pub card: &'static MissionCard,
    pub state: MissionState,
    /// Partie enregistrée et date de sa dernière sauvegarde.
    pub run: Option<(RunScore, Timestamp)>,
    pub completed_at: Option<Timestamp>,
    pub xp: u32,
    pub max_xp: u32,
    /// Chemins vers le flag déjà suivis, sur `paths_total`.
    pub paths_found: u32,
    pub paths_total: u32,
    pub is_fixed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MissionState {
    New,
    InProgress,
    /// Réussie au moins une fois, même si une autre partie est en cours.
    Completed,
}

impl ListMissions {
    pub fn new(missions: &'static MissionRegistry, progress: Arc<dyn ProgressRepository>) -> Self {
        Self { missions, progress }
    }

    pub async fn execute(&self, user_id: &UserId) -> Result<Dashboard, TechnicalError> {
        let mut records = self.progress.records(user_id).await?;
        let missions: Vec<MissionOverview> = (0..)
            .zip(self.missions.all())
            .filter_map(|(order, mission)| {
                let card = self.missions.card(mission.id())?;
                let record = records.remove(mission.id()).unwrap_or_default();
                Some(MissionOverview::new(order, mission, card, record))
            })
            .collect();
        let total_xp = missions.iter().map(|mission| mission.xp).sum();
        Ok(Dashboard {
            total_xp,
            max_xp: missions.iter().map(|mission| mission.max_xp).sum(),
            rank: RankPosition::of(total_xp),
            missions,
        })
    }
}

impl MissionOverview {
    fn new(
        order: u32,
        mission: &'static dyn Mission,
        card: &'static MissionCard,
        record: MissionRecord,
    ) -> Self {
        let rules = ScoringRules::of(mission);
        let paths: Vec<String> = mission
            .paths()
            .iter()
            .map(|path| path.id().to_owned())
            .collect();
        let state = match &record {
            MissionRecord {
                completed: Some(_), ..
            } => MissionState::Completed,
            MissionRecord { run: Some(_), .. } => MissionState::InProgress,
            _ => MissionState::New,
        };
        let completed_at = record
            .completed
            .as_ref()
            .map(|done| done.first_completed_at);
        let progress = record
            .completed
            .map_or_else(MissionProgress::default, |done| done.progress);
        // Un chemin retiré de la mission depuis ne compte plus.
        let is_found = |path: &&String| progress.paths_found().contains(path);
        Self {
            id: mission.id(),
            order,
            card,
            state,
            run: record.run,
            completed_at,
            xp: rules.xp(&progress),
            paths_found: paths.iter().filter(is_found).count() as u32,
            paths_total: paths.len() as u32,
            max_xp: rules.xp(&MissionProgress::new(mission.base_xp(), paths, None)),
            is_fixed: progress.fix().is_some(),
        }
    }
}
