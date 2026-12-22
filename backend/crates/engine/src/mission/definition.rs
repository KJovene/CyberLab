use std::fmt;

use crate::clock::SimClock;
use crate::events::GameEvent;
use crate::world::{World, WorldError};

/// Condition vérifiée sur les événements de la partie, jamais sur l'heure ni sur le texte des commandes. Une fonction
/// écrite dans le code, ou construite une fois d'après des données (mission d'essai).
pub type Condition = &'static (dyn Fn(&[GameEvent]) -> bool + Sync);

/// Le flag de la mission a été validé.
pub fn has_captured_flag(events: &[GameEvent]) -> bool {
    events.contains(&GameEvent::FlagSubmitted { correct: true })
}

/// Mission jouable. Ce qui ne sert qu'à la présenter (titre, thématique…) est dans le catalogue.
pub trait Mission: Sync {
    fn id(&self) -> &'static str;

    fn flag(&self) -> &str;

    /// XP d'une partie réussie sans indice.
    fn base_xp(&self) -> u32;

    /// Objectifs, dans l'ordre où le joueur les découvre.
    fn objectives(&self) -> &[Objective];

    /// Façons d'obtenir le flag.
    fn paths(&self) -> &[FlagPath];

    /// Monde neuf, à l'heure de `clock`.
    fn create_world(&self, clock: SimClock) -> Result<World, WorldError>;
}

/// Étape d'une mission.
pub struct Objective {
    id: &'static str,
    label: &'static str,
    guide: Option<&'static str>,
    hints: [&'static str; 3],
    is_done: Condition,
}

impl Objective {
    /// `hints` : du plus vague au plus précis.
    pub const fn new(
        id: &'static str,
        label: &'static str,
        hints: [&'static str; 3],
        is_done: Condition,
    ) -> Self {
        Self {
            id,
            label,
            guide: None,
            hints,
            is_done,
        }
    }

    /// Ajoute une explication, montrée quand l'objectif devient l'objectif en cours.
    pub const fn with_guide(mut self, guide: &'static str) -> Self {
        self.guide = Some(guide);
        self
    }

    pub fn id(&self) -> &'static str {
        self.id
    }

    pub fn label(&self) -> &'static str {
        self.label
    }

    pub fn guide(&self) -> Option<&'static str> {
        self.guide
    }

    /// Indices, du plus vague au plus précis.
    pub fn hints(&self) -> &[&'static str; 3] {
        &self.hints
    }

    pub fn is_done(&self, events: &[GameEvent]) -> bool {
        (self.is_done)(events)
    }
}

/// Chemin vers le flag.
pub struct FlagPath {
    id: &'static str,
    label: &'static str,
    category: &'static str,
    is_achieved: Condition,
}

impl FlagPath {
    pub const fn new(
        id: &'static str,
        label: &'static str,
        category: &'static str,
        is_achieved: Condition,
    ) -> Self {
        Self {
            id,
            label,
            category,
            is_achieved,
        }
    }

    pub fn id(&self) -> &'static str {
        self.id
    }

    pub fn label(&self) -> &'static str {
        self.label
    }

    /// Famille de la faille exploitée.
    pub fn category(&self) -> &'static str {
        self.category
    }

    pub fn is_achieved(&self, events: &[GameEvent]) -> bool {
        (self.is_achieved)(events)
    }
}

impl fmt::Debug for Objective {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "Objective({})", self.id)
    }
}

impl fmt::Debug for FlagPath {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "FlagPath({})", self.id)
    }
}
