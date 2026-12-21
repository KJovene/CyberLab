import type { SavedAction } from "@/domain/generated";
import type { SavedRun } from "@/domain/run";

/** Réponse du serveur à une sauvegarde. */
export type SaveResult =
  /** `startedAt` : début que le serveur a retenu pour la partie. */
  | { kind: "saved"; startedAt: string }
  | { kind: "signedOut" }
  /** Une autre sauvegarde du joueur est en cours. */
  | { kind: "concurrent" }
  | { kind: "busy"; retryAfterMs: number | null }
  /** Réseau coupé ou serveur en panne. */
  | { kind: "unreachable" }
  /** Partie recommencée ailleurs. */
  | { kind: "restarted" }
  | { kind: "invalid" }
  | { kind: "tooLong" }
  /** Trop longue à vérifier. */
  | { kind: "tooHeavy" };

export interface SaveOptions {
  /** La page est peut-être en train de se fermer : la requête doit lui survivre. */
  leaving?: boolean;
}

/** Parties enregistrées. `load` et `reset` lèvent les erreurs de `application/errors.ts`. */
export interface RunGateway {
  /** `null` : aucune partie enregistrée. */
  load(missionId: string): Promise<SavedRun | null>;
  /** Ne lève jamais d'exception : un échec est un résultat. */
  save(missionId: string, startedAt: string, actions: readonly SavedAction[], options?: SaveOptions): Promise<SaveResult>;
  reset(missionId: string): Promise<void>;
}
