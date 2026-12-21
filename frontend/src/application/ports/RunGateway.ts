import type { RunKey, RunRecord, SavedRun } from "@/domain/run";

/** Réponse du serveur à une sauvegarde. */
export type SaveResult =
  /** `startedAt` : début que le serveur a retenu pour la partie. */
  | { kind: "saved"; startedAt: string }
  | { kind: "signedOut" }
  /** Une autre sauvegarde du joueur est en cours. */
  | { kind: "concurrent" }
  /** Réseau coupé, serveur en panne ou occupé ; `retryAfterMs` : délai demandé par le serveur, 0 sans demande. */
  | { kind: "unavailable"; retryAfterMs: number }
  /** Partie recommencée ailleurs. */
  | { kind: "restarted" }
  /** Un autre joueur est maintenant connecté. */
  | { kind: "otherPlayer" }
  | { kind: "invalid" }
  | { kind: "tooLong" }
  /** Trop longue à vérifier. */
  | { kind: "tooHeavy" };

/**
 * Parties enregistrées. Le serveur refuse de modifier la partie d'un autre joueur que celui de la clé. `load` et `reset`
 * lèvent les erreurs de `application/errors.ts`.
 */
export interface RunGateway {
  /** Partie du joueur connecté ; `null` : aucune partie enregistrée. */
  load(missionId: string): Promise<SavedRun | null>;
  /**
   * Ne lève jamais d'exception : un échec est un résultat. La requête survit à la fermeture de la page, sauf pour une
   * très longue partie.
   */
  save(key: RunKey, record: RunRecord): Promise<SaveResult>;
  reset(key: RunKey): Promise<void>;
}
