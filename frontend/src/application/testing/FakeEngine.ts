import { INTERRUPTED, type ExecOutput, type Hint, type RunState, type SavedAction, type TranscriptEntry } from "@/domain/generated";
import type { GameEngine, GameSessionPort } from "../ports/GameEngine";

/** Ligne qui arrête le moteur simulé. */
export const CRASHING_LINE = "plante";
/** Ligne que le moteur simulé annule : la partie ne change pas. */
export const CANCELLED_LINE = "trop longue";
/** Ligne qui attend un mot de passe ; la suivante est ce mot de passe, refusé quel qu'il soit. */
export const PASSWORD_LINE = "su";
const PASSWORD_PROMPT = "Password: ";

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
  readonly #actions: SavedAction[] = [];
  readonly #transcript: TranscriptEntry[] = [];
  readonly #history: string[] = [];
  #isMasked = false;

  constructor(engine: FakeEngine, generation: number, startedAt: string, actions: readonly SavedAction[]) {
    this.#engine = engine;
    this.#generation = generation;
    this.#startedAt = startedAt;
    for (const action of actions) {
      if ("line" in action) this.#run(String(action.line));
      else if (action.type === "interrupt") this.interrupt();
      else this.#actions.push(action);
    }
  }

  execute(line: string): ExecOutput {
    this.#alive();
    if (line === CRASHING_LINE) this.#engine.crash();
    if (line === CANCELLED_LINE) return this.#output({ stderr: "ligne annulée", exitCode: 1 });
    return this.#run(line);
  }

  interrupt(): ExecOutput {
    this.#alive();
    if (!this.#isMasked) return this.#output({});
    const prompt = this.prompt();
    this.#isMasked = false;
    this.#actions.push({ type: "interrupt" });
    return this.#record(prompt, "^C", this.#output({ exitCode: INTERRUPTED }));
  }

  requestHint(): Hint | null {
    this.#alive();
    this.#actions.push({ type: "hint" });
    return { objectiveLabel: "Lire", level: 1, text: "Cherche un fichier." };
  }

  prompt(): string {
    this.#alive();
    return this.#isMasked ? PASSWORD_PROMPT : "$ ";
  }

  isInputMasked(): boolean {
    this.#alive();
    return this.#isMasked;
  }

  history(): string[] {
    this.#alive();
    return [...this.#history];
  }

  /** Deux objectifs, remplis par les lignes « un » et « deux ». */
  state(): RunState {
    this.#alive();
    const done = ["un", "deux"].map((line) => this.#history.includes(line));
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
    return [...this.#transcript];
  }

  free(): void {
    this.#alive();
    this.#engine.freed++;
  }

  #run(line: string): ExecOutput {
    const prompt = this.prompt();
    this.#actions.push({ type: "cmd", line });
    if (this.#isMasked) {
      this.#isMasked = false;
      return this.#record(prompt, "", this.#output({ stderr: "su: Authentication failure", exitCode: 1 }));
    }
    this.#history.push(line);
    this.#isMasked = line === PASSWORD_LINE;
    return this.#record(prompt, line, this.#output(this.#isMasked ? {} : { stdout: `${line} à ${this.#startedAt}\n` }));
  }

  #record(prompt: string, line: string, output: ExecOutput): ExecOutput {
    this.#transcript.push({ prompt, line, output });
    return output;
  }

  #output(fields: Partial<ExecOutput>): ExecOutput {
    return { stdout: "", stderr: "", exitCode: 0, clear: false, ...(this.#isMasked && { masked: true }), ...fields };
  }

  #alive(): void {
    this.#engine.assertAlive(this.#generation);
  }
}
