import type { SavedAction } from "@/domain/generated";
import type { SavedRun } from "@/domain/run";
import type { RunGateway, SaveResult } from "../ports/RunGateway";

export interface RecordedSave {
  missionId: string;
  startedAt: string;
  lines: unknown[];
}

/** Serveur simulé : répond ce que le test a prévu, sinon enregistre la partie. */
export class ScriptedRunGateway implements RunGateway {
  readonly saves: RecordedSave[] = [];
  readonly resets: string[] = [];
  stored: SavedRun | null = null;
  loadError: Error | null = null;
  resetError: Error | null = null;
  /** `reset` attend cette promesse avant de répondre. */
  resetting: Promise<undefined> | null = null;
  readonly #answers: (SaveResult | Promise<SaveResult>)[] = [];

  /** Réponses des prochaines sauvegardes, dans l'ordre. */
  answer(...answers: (SaveResult | Promise<SaveResult>)[]): void {
    this.#answers.push(...answers);
  }

  /** Prochaine sauvegarde sans réponse jusqu'à l'appel de la fonction renvoyée. */
  hold(): (result?: SaveResult) => void {
    const { promise, resolve } = Promise.withResolvers<SaveResult>();
    this.#answers.push(promise);
    return (result = { kind: "saved", startedAt: this.saves.at(-1)?.startedAt ?? "" }) => resolve(result);
  }

  async load(): Promise<SavedRun | null> {
    if (this.loadError) throw this.loadError;
    return this.stored;
  }

  async save(missionId: string, startedAt: string, actions: readonly SavedAction[]): Promise<SaveResult> {
    const lines = actions.map((action) => ("line" in action ? action.line : action.type));
    this.saves.push({ missionId, startedAt, lines });
    return this.#answers.shift() ?? { kind: "saved", startedAt };
  }

  async reset(missionId: string): Promise<void> {
    await this.resetting;
    if (this.resetError) throw this.resetError;
    this.resets.push(missionId);
  }
}
