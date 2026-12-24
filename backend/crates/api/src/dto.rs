//! Formes JSON échangées avec l'interface.

use std::borrow::Cow;

use cyberlab_application::domain::{Rank, RankPosition, StoredRun, User};
use cyberlab_application::use_cases::{Dashboard, MissionOverview, MissionState, SavedRun};
use cyberlab_engine::game::SavedAction;
use cyberlab_missions::catalogue::{Format, Level, Tag, Topic};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct HealthResponse {
    pub ok: bool,
}

/// Toute réponse d'erreur.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS), ts(optional_fields))]
pub struct ErrorResponse {
    /// Message à montrer au joueur.
    pub error: Cow<'static, str>,
    /// Donné quand l'interface doit réagir autrement qu'en montrant le message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<ErrorCode>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum ErrorCode {
    /// La partie a été recommencée ailleurs : celle de cet onglet n'est plus à jour.
    Restarted,
    /// La partie envoyée est celle d'un autre joueur que celui de la session.
    OtherPlayer,
}

#[derive(Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

/// Réponse à une connexion et à la lecture de la session.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct SessionResponse {
    pub user: UserDto,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct UserDto {
    pub id: String,
    pub username: String,
    pub email: String,
}

/// Partie envoyée par l'interface. Un résultat annoncé avec elle est ignoré.
#[cfg(feature = "typescript")]
#[expect(
    dead_code,
    reason = "décrit la requête, que `received_run.rs` lit sans la construire en entier"
)]
#[derive(ts_rs::TS)]
#[ts(rename_all = "camelCase", optional_fields)]
pub struct SaveRunRequest {
    pub actions: Vec<SavedAction>,
    /// Début de la partie (ISO 8601), retenu à la première sauvegarde.
    pub started_at: Option<String>,
}

/// Partie telle que le serveur l'a calculée.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SavedRunResponse {
    pub done: u32,
    pub total: u32,
    pub captured: bool,
    pub hints_used: u32,
    /// XP de la mission, toutes parties confondues.
    pub xp_earned: u32,
    /// Début retenu : s'il diffère du sien, le navigateur rejoue sa partie avec lui.
    pub started_at: String,
}

/// Partie enregistrée ; `null` s'il n'y en a pas.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(untagged, rename_all_fields = "camelCase")]
pub enum StoredRunResponse {
    Readable {
        /// Toujours vrai.
        #[cfg_attr(feature = "typescript", ts(type = "true"))]
        readable: bool,
        actions: Vec<SavedAction>,
        started_at: String,
    },
    /// Le journal ne peut pas être relu : l'interface le signale et ne l'écrase pas d'elle-même.
    Unreadable {
        /// Toujours faux.
        #[cfg_attr(feature = "typescript", ts(type = "false"))]
        readable: bool,
        started_at: String,
    },
}

/// Catalogue avec l'avancement du joueur.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MissionsResponse {
    pub total_xp: u32,
    pub max_xp: u32,
    pub rank: RankPositionDto,
    pub missions: Vec<MissionDto>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct RankPositionDto {
    pub current: RankDto,
    /// `null` au dernier rang.
    pub next: Option<RankDto>,
    /// Chemin parcouru jusqu'au rang suivant, de 0 à 1.
    pub progress: f64,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RankDto {
    pub id: &'static str,
    pub label: &'static str,
    pub min_xp: u32,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MissionDto {
    pub id: &'static str,
    pub order: u32,
    pub title: &'static str,
    pub thematique: Topic,
    pub niveau: Level,
    pub format: Format,
    pub etiquettes: &'static [Tag],
    pub summary: &'static str,
    /// Ordre de mission.
    pub briefing: &'static str,
    /// Adresses que le joueur a le droit d'attaquer.
    pub scope: &'static [&'static str],
    pub state: MissionStateDto,
    /// Partie enregistrée.
    pub run: Option<RunSummaryDto>,
    /// Dernière sauvegarde de cette partie, en millisecondes depuis 1970.
    pub updated_at: Option<i64>,
    /// Première réussite (ISO 8601).
    pub completed_at: Option<String>,
    pub xp: u32,
    pub max_xp: u32,
    pub paths: PathCountDto,
    /// `null` : la phase de correction n'est pas encore portée, et le joueur ne l'avait pas validée.
    pub fix: Option<FixStateDto>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum MissionStateDto {
    Nouvelle,
    EnCours,
    Terminee,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum FixStateDto {
    Validee,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct RunSummaryDto {
    pub done: u32,
    pub total: u32,
    pub captured: bool,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct PathCountDto {
    pub found: u32,
    pub total: u32,
}

impl From<User> for SessionResponse {
    fn from(user: User) -> Self {
        Self {
            user: UserDto {
                id: user.id.to_string(),
                username: user.username,
                email: user.email,
            },
        }
    }
}

impl From<SavedRun> for SavedRunResponse {
    fn from(run: SavedRun) -> Self {
        Self {
            done: run.score.done,
            total: run.score.total,
            captured: run.score.captured,
            hints_used: run.score.hints_used,
            xp_earned: run.xp_earned,
            started_at: run.started_at.to_iso(),
        }
    }
}

impl From<StoredRun> for StoredRunResponse {
    fn from(run: StoredRun) -> Self {
        let started_at = run.started_at.to_iso();
        match run.actions {
            Some(actions) => Self::Readable {
                readable: true,
                actions,
                started_at,
            },
            None => Self::Unreadable {
                readable: false,
                started_at,
            },
        }
    }
}

impl From<Dashboard> for MissionsResponse {
    fn from(dashboard: Dashboard) -> Self {
        Self {
            total_xp: dashboard.total_xp,
            max_xp: dashboard.max_xp,
            rank: dashboard.rank.into(),
            missions: dashboard
                .missions
                .into_iter()
                .map(MissionDto::from)
                .collect(),
        }
    }
}

impl From<RankPosition> for RankPositionDto {
    fn from(position: RankPosition) -> Self {
        Self {
            current: position.current.into(),
            next: position.next.map(RankDto::from),
            progress: position.progress,
        }
    }
}

impl From<Rank> for RankDto {
    fn from(rank: Rank) -> Self {
        Self {
            id: rank.id,
            label: rank.label,
            min_xp: rank.min_xp,
        }
    }
}

impl From<MissionOverview> for MissionDto {
    fn from(mission: MissionOverview) -> Self {
        let card = mission.card;
        Self {
            id: mission.id,
            order: mission.order,
            title: card.title(),
            thematique: card.topic(),
            niveau: card.level(),
            format: card.format(),
            etiquettes: card.tags(),
            summary: card.summary(),
            briefing: card.briefing(),
            scope: card.scope(),
            state: mission.state.into(),
            run: mission.run.map(|(score, _)| RunSummaryDto {
                done: score.done,
                total: score.total,
                captured: score.captured,
            }),
            updated_at: mission.run.map(|(_, updated_at)| updated_at.as_ms()),
            completed_at: mission.completed_at.map(|date| date.to_iso()),
            xp: mission.xp,
            max_xp: mission.max_xp,
            paths: PathCountDto {
                found: mission.paths_found,
                total: mission.paths_total,
            },
            fix: mission.is_fixed.then_some(FixStateDto::Validee),
        }
    }
}

impl From<MissionState> for MissionStateDto {
    fn from(state: MissionState) -> Self {
        match state {
            MissionState::New => Self::Nouvelle,
            MissionState::InProgress => Self::EnCours,
            MissionState::Completed => Self::Terminee,
        }
    }
}
