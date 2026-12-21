//! Catalogue : ce qui présente une mission au joueur avant qu'il la commence.

mod criteria;
mod tag;

pub use criteria::{Format, Level, Topic};
use serde::Serialize;
pub use tag::{Tag, TagKind};

/// Fiche d'une mission.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct MissionCard {
    pub(crate) title: &'static str,
    pub(crate) topic: Topic,
    pub(crate) level: Level,
    pub(crate) format: Format,
    pub(crate) tags: &'static [Tag],
    pub(crate) summary: &'static str,
    pub(crate) briefing: &'static str,
    /// Adresses que le joueur a le droit d'attaquer.
    pub(crate) scope: &'static [&'static str],
}

impl MissionCard {
    pub fn title(&self) -> &'static str {
        self.title
    }

    pub fn topic(&self) -> Topic {
        self.topic
    }

    pub fn level(&self) -> Level {
        self.level
    }

    pub fn format(&self) -> Format {
        self.format
    }

    pub fn tags(&self) -> &'static [Tag] {
        self.tags
    }

    pub fn summary(&self) -> &'static str {
        self.summary
    }

    pub fn briefing(&self) -> &'static str {
        self.briefing
    }

    pub fn scope(&self) -> &'static [&'static str] {
        self.scope
    }
}
