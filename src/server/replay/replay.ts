/**
 * Rejeu d'une partie par le moteur, sans base ni session : exécuté dans le processus de rejeu (`child.ts`),
 * ou dans le processus pour les tests qui utilisent des missions de test (`replayInProcess`).
 * Ce module ne doit importer ni `server-only`, ni la base, ni Next : il est chargé par le processus de rejeu.
 */
import { MissionRun } from "@/engine/game/missionRun";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import type { SavedAction } from "@/engine/game/runActions";
import type { CapturedRun } from "@/engine/game/scoring";
import { missions as registry } from "@/missions";

/** Durée maximale du rejeu serveur d'une sauvegarde (budget coopératif du moteur, `ReplayBudgetError`). */
export const REPLAY_BUDGET_MS = 3000;

export type ReplayInput = {
  missionId: string;
  actions: readonly SavedAction[];
  /** Date de début de la partie (ISO 8601), départ de l'horloge simulée. */
  startedAt: string;
  /** Budget coopératif (tests) ; défaut `REPLAY_BUDGET_MS`. */
  budgetMs?: number;
};

/** Résultat du rejeu : ce que `saveRun` enregistre (valeurs plates, transmissibles entre threads). */
export type ReplayResult = {
  done: number;
  total: number;
  captured: boolean;
  hintsUsed: number;
  paths: string[];
  fix: CapturedRun["fix"];
};

export type Replayer = (input: ReplayInput) => Promise<ReplayResult>;

/** Rejoue les actions avec le moteur ; lève `ReplayBudgetError` au-delà du budget. */
export function replayRun(input: ReplayInput, list: readonly MissionDefinition[] = registry): ReplayResult {
  const def = list.find((m) => m.id === input.missionId);
  if (!def) throw new Error(`Mission inconnue : ${input.missionId}`);
  const deadline = Date.now() + (input.budgetMs ?? REPLAY_BUDGET_MS);
  const run = MissionRun.restore(def, input.actions, {
    startedAt: new Date(input.startedAt),
    keepTranscript: false,
    shouldStop: () => Date.now() > deadline,
  });
  const { done, total, captured } = run.progress();
  const { validated, revealed, revealedBeforeValidation, hardening } = run.fixState();
  return {
    done,
    total,
    captured,
    hintsUsed: run.hintsUsed(),
    paths: [...run.pathsAchieved()],
    fix: { validated, revealed, revealedBeforeValidation, hardening },
  };
}

/** Rejeu dans le processus, avec les missions `list` : TESTS uniquement (la production passe par le processus de rejeu). */
export const replayInProcess =
  (list: readonly MissionDefinition[]): Replayer =>
  async (input) =>
    replayRun(input, list);
