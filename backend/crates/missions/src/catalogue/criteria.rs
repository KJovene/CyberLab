use serde::Serialize;

/// Thématique d'une mission : elle n'en a qu'une.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct Topic {
    id: &'static str,
    label: &'static str,
    description: &'static str,
}

impl Topic {
    pub const DISCOVERY: Self = Self {
        id: "decouverte",
        label: "Découverte",
        description: "Tes premiers pas : le terminal, la méthode d'un audit et une première faille, guidés pas à pas.",
    };
    pub const LINUX: Self = Self {
        id: "linux",
        label: "Linux et système",
        description: "Te repérer sur un système Linux et l'administrer : fichiers, droits, processus, journaux et services.",
    };
    pub const NETWORK: Self = Self {
        id: "reseau",
        label: "Réseau",
        description: "Découvrir les machines d'un réseau et leurs services, puis exploiter ceux qui sont mal protégés.",
    };
    pub const WEB: Self = Self {
        id: "web",
        label: "Web",
        description: "Comprendre comment un site répond, trouver ses failles et les corriger.",
    };
    pub const CRYPTO: Self = Self {
        id: "crypto",
        label: "Mots de passe et cryptographie",
        description: "Mots de passe, empreintes et chiffrement : les casser pour apprendre à bien les choisir.",
    };
    pub const FORENSICS: Self = Self {
        id: "traces",
        label: "Analyse de traces",
        description: "Lire journaux, captures et fichiers pour reconstituer ce qui s'est passé sur une machine.",
    };
    pub const PROGRAMMING: Self = Self {
        id: "programmation",
        label: "Programmation et automatisation",
        description: "Écrire des scripts et des programmes qui font à ta place les tâches répétitives.",
    };
    pub const WINDOWS: Self = Self {
        id: "windows",
        label: "Windows et Active Directory",
        description: "Postes Windows et annuaire Active Directory : comptes, droits et attaques courantes.",
    };
    pub const DEFENSE: Self = Self {
        id: "defense",
        label: "Défense et durcissement",
        description: "Protéger un système : durcir sa configuration, le surveiller et réagir à un incident.",
    };

    pub fn id(&self) -> &'static str {
        self.id
    }
}

/// Niveau, de 1 à 4.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct Level {
    id: u8,
    label: &'static str,
}

impl Level {
    pub const BEGINNER: Self = Self {
        id: 1,
        label: "Débutant",
    };
    pub const INTERMEDIATE: Self = Self {
        id: 2,
        label: "Intermédiaire",
    };
    pub const ADVANCED: Self = Self {
        id: 3,
        label: "Avancé",
    };
    pub const EXPERT: Self = Self {
        id: 4,
        label: "Expert",
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct Format {
    id: &'static str,
    label: &'static str,
}

impl Format {
    /// Une histoire complète : attaque puis correction, ou mission d'administration.
    pub const SCENARIO: Self = Self {
        id: "scenario",
        label: "Scénario",
    };
    /// Atelier centré sur un outil.
    pub const TOOL: Self = Self {
        id: "outil",
        label: "Atelier outil",
    };
}
