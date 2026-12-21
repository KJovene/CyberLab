import type { ExecOutput, Hint, RunState, SavedAction, TranscriptEntry } from "@/domain/generated";

/** Partie ouverte dans le moteur. Toute exception d'une de ces méthodes signifie que le moteur s'est arrêté. */
export interface GameSessionPort {
  execute(line: string): ExecOutput;
  requestHint(): Hint | null;
  prompt(): string;
  state(): RunState;
  actions(): SavedAction[];
  /** Toutes les lignes de la partie : à lire à l'ouverture seulement, `execute` donne la suite. */
  transcript(): TranscriptEntry[];
  /** Libère la mémoire de la partie. Interdit après un arrêt du moteur. */
  free(): void;
}

export interface GameEngine {
  /** Prépare le moteur ; sans effet s'il l'est déjà. */
  load(): Promise<void>;
  create(missionId: string, startedAt: string): GameSessionPort;
  /** Rejoue `actions` ; lève une exception si la partie ne peut pas être relue. */
  restore(missionId: string, startedAt: string, actions: readonly SavedAction[]): GameSessionPort;
  /** Repart d'un moteur neuf après un arrêt : les parties ouvertes sont perdues. */
  reset(): Promise<void>;
}
