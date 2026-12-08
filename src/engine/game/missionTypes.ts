import type { GameEvent } from "../events/eventLog";
import type { World } from "../world/types";

export type Domain = "bases" | "web" | "reseau";

export interface Objective {
  id: string;
  label: string;
  /** Texte pédagogique affiché quand l'objectif devient l'objectif courant (initiation). */
  guide?: string;
  isDone: (events: readonly GameEvent[]) => boolean;
  hints: [string, string, string];
}

export interface FlagPath {
  id: string;
  label: string;
  category: string;
  achieved: (events: readonly GameEvent[]) => boolean;
}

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
  createWorld: (clock: () => Date) => World;
}

export type MissionPhase = "attack" | "captured";
