/**
 * Critères fixes du catalogue : thématiques, niveaux et formats. Le mot « thématique » évite la confusion
 * avec les thèmes visuels. Chaque mission en déclare une seule de chaque (`MissionDefinition`).
 */

const DEFS = [
  {
    id: "decouverte",
    label: "Découverte",
    description: "Tes premiers pas : le terminal, la méthode d'un audit et une première faille, guidés pas à pas.",
  },
  {
    id: "linux",
    label: "Linux et système",
    description: "Te repérer sur un système Linux et l'administrer : fichiers, droits, processus, journaux et services.",
  },
  {
    id: "reseau",
    label: "Réseau",
    description: "Découvrir les machines d'un réseau et leurs services, puis exploiter ceux qui sont mal protégés.",
  },
  {
    id: "web",
    label: "Web",
    description: "Comprendre comment un site répond, trouver ses failles et les corriger.",
  },
  {
    id: "crypto",
    label: "Mots de passe et cryptographie",
    description: "Mots de passe, empreintes et chiffrement : les casser pour apprendre à bien les choisir.",
  },
  {
    id: "traces",
    label: "Analyse de traces",
    description: "Lire journaux, captures et fichiers pour reconstituer ce qui s'est passé sur une machine.",
  },
  {
    id: "programmation",
    label: "Programmation et automatisation",
    description: "Écrire des scripts et des programmes qui font à ta place les tâches répétitives.",
  },
  {
    id: "windows",
    label: "Windows et Active Directory",
    description: "Postes Windows et annuaire Active Directory : comptes, droits et attaques courantes.",
  },
  {
    id: "defense",
    label: "Défense et durcissement",
    description: "Protéger un système : durcir sa configuration, le surveiller et réagir à un incident.",
  },
] as const;

export type ThematiqueId = (typeof DEFS)[number]["id"];

export interface Thematique {
  id: ThematiqueId;
  label: string;
  /** Une phrase, affichée sous le titre de la section. */
  description: string;
}

/** Les thématiques, dans l'ordre d'affichage. */
export const THEMATIQUES: Thematique[] = DEFS.map((d) => ({ ...d }));

export const THEMATIQUE_LABEL = Object.fromEntries(DEFS.map((d) => [d.id, d.label])) as Record<ThematiqueId, string>;

export type Niveau = 1 | 2 | 3 | 4;

export const NIVEAU_LABEL: Record<Niveau, string> = { 1: "Débutant", 2: "Intermédiaire", 3: "Avancé", 4: "Expert" };

/**
 * `scenario` : une histoire complète (attaque puis correction, ou mission d'administration) ;
 * `outil` : atelier centré sur un outil et son usage poussé.
 */
export type Format = "scenario" | "outil";

export const FORMAT_LABEL: Record<Format, string> = { scenario: "Scénario", outil: "Atelier outil" };
