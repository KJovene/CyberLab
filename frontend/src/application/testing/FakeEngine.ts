import type { ExecOutput, Hint, RunState, SavedAction, TranscriptEntry } from "@/domain/generated";
import type { GameEngine, GameSessionPort } from "../ports/GameEngine";

/** Ligne qui arrête le moteur simulé. */
export const CRASHING_LINE = "plante";

/**
 * Moteur simulé, avec les mêmes contraintes que le vrai : après un arrêt, plus aucune partie ne répond, `free`
 * comprise, jusqu'à `reset` ; une partie d'avant `reset` reste inutilisable.
 */
export class FakeEngine implements GameEngine {
  loads = 0;
  resets = 0;
  freed = 0;
  /** Parties ouvertes, dans l'ordre : `startedAt` et nombre d'actions rejouées. */
  readonly opened: { startedAt: string; replayed: number }[] = [];
  loadError: Error | null = null;
  /** Lève une exception aux prochains appels de `create` ou `restore`. */
  failingOpens = 0;
  /** Arrête le moteur à son prochain appel, quel qu'il soit. */
  stopOnNextCall = false;
  #generation = 0;
  #stopped = false;

  async load(): Promise<void> {
    this.loads++;
    if (this.loadError) throw this.loadError;
  }

  create(missionId: string, startedAt: string): GameSessionPort {
    return this.restore(missionId, startedAt, []);
  }

  restore(_missionId: string, startedAt: string, actions: readonly SavedAction[]): GameSessionPort {
    if (this.failingOpens > 0) {
      this.failingOpens--;
      this.#stopped = true;
    }
    this.assertAlive(this.#generation);
    this.opened.push({ startedAt, replayed: actions.length });
    return new FakeSession(this, this.#generation, startedAt, actions);
  }

  async reset(): Promise<void> {
    this.resets++;
    this.#generation++;
    this.#stopped = false;
  }

  crash(): never {
    this.#stopped = true;
    throw new Error("unreachable");
  }

  assertAlive(generation: number): void {
    if (this.stopOnNextCall) {
      this.stopOnNextCall = false;
      this.#stopped = true;
    }
    if (this.#stopped || generation !== this.#generation) throw new Error("moteur arrêté");
  }
}

class FakeSession implements GameSessionPort {
  readonly #engine: FakeEngine;
  readonly #generation: number;
  readonly #startedAt: string;
  readonly #actions: SavedAction[];

  constructor(engine: FakeEngine, generation: number, startedAt: string, actions: readonly SavedAction[]) {
    this.#engine = engine;
    this.#generation = generation;
    this.#startedAt = startedAt;
    this.#actions = [...actions];
  }

  execute(line: string): ExecOutput {
    this.#alive();
    if (line === CRASHING_LINE) this.#engine.crash();
    this.#actions.push({ type: "cmd", line });
    return this.#output(line);
  }

  requestHint(): Hint | null {
    this.#alive();
    this.#actions.push({ type: "hint" });
    return { objectiveLabel: "Lire", level: 1, text: "Cherche un fichier." };
  }

  prompt(): string {
    this.#alive();
    return "$ ";
  }

  /** Deux objectifs, remplis par les lignes « un » et « deux ». */
  state(): RunState {
    this.#alive();
    const lines = this.#lines();
    const done = ["un", "deux"].map((line) => lines.includes(line));
    const objectives = done.map((isDone, i) => ({ id: `o${i + 1}`, label: `Objectif ${i + 1}`, done: isDone, current: done.indexOf(false) === i }));
    return {
      phase: done.includes(false) ? "attack" : "captured",
      done: done.filter(Boolean).length,
      total: 2,
      objectives,
      paths: [],
      hintsUsed: this.#actions.filter((action) => action.type === "hint").length,
      xp: 0,
    };
  }

  actions(): SavedAction[] {
    this.#alive();
    return [...this.#actions];
  }

  transcript(): TranscriptEntry[] {
    this.#alive();
    return this.#lines().map((line) => ({ prompt: "$ ", line, output: this.#output(line) }));
  }

  free(): void {
    this.#alive();
    this.#engine.freed++;
  }

  #lines(): string[] {
    return this.#actions.flatMap((action) => ("line" in action ? [String(action.line)] : []));
  }

  #output(line: string): ExecOutput {
    return { stdout: `${line} à ${this.#startedAt}\n`, stderr: "", exitCode: 0, clear: false };
  }

  #alive(): void {
    this.#engine.assertAlive(this.#generation);
  }
}
