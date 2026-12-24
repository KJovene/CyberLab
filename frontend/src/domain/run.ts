import type { SavedAction, StoredRunResponse } from "./generated";

/** Partie gardée par le serveur ; `readable: false` : son journal n'a pas pu être relu. */
export type SavedRun = StoredRunResponse;

/** Ce qui suffit à rejouer une partie : son début (départ de l'horloge simulée) et son journal. */
export interface RunRecord {
  readonly startedAt: string;
  readonly actions: readonly SavedAction[];
}

/** À qui est une partie, et de quelle mission. */
export interface RunKey {
  readonly playerId: string;
  readonly missionId: string;
}
