import type { GameEvent } from "../events/eventLog";
import type { World } from "../world/types";

export type Domain = "bases" | "web" | "reseau";

/**
 * Objectif d'une mission. `isDone` ne lit que les événements : objectives, paths and events must
 * never depend on the clock (le serveur rejoue avec une horloge fixe, le navigateur avec l'heure réelle).
 */
export interface Objective {
  id: string;
  label: string;
  /** Texte pédagogique affiché quand l'objectif devient l'objectif courant (initiation). */
  guide?: string;
  isDone: (events: readonly GameEvent[]) => boolean;
  hints: [string, string, string];
}

/** Chemin vers le flag. `achieved` ne dépend que des événements, jamais de l'horloge (voir `Objective`). */
export interface FlagPath {
  id: string;
  label: string;
  category: string;
  achieved: (events: readonly GameEvent[]) => boolean;
}

/**
 * Définition d'une mission. Invariant du rejeu serveur : objectives, paths and events must never
 * depend on the clock. L'horloge (`createWorld`) ne sert qu'aux sorties affichées (dates nmap,
 * en-tête HTTP Date, `ls -l`) ; vérifié par `src/missions/00-initiation/replay.test.ts`.
 */
export interface MissionDefinition {
  id: string;
  order: number;
  title: string;
  domain: Domain;
  difficulty: 1 | 2 | 3;
  xp: number;
  /** Ids des missions à réussir avant celle-ci. */
  requires?: string[];
  summary: string;
  briefing: string;
  /** Adresses autorisées pour l'engagement, affichées dans le bandeau de périmètre. */
  scope: string[];
  objectives: Objective[];
  flag: string;
  paths: FlagPath[];
  debrief: string;
  /** L'horloge n'alimente que l'affichage : aucun événement ne doit en dépendre. */
  createWorld: (clock: () => Date) => World;
}

export type MissionPhase = "attack" | "captured";
