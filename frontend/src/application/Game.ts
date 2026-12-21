import type { Hint, RunState } from "@/domain/generated";
import { commandHistory, type RunRecord } from "@/domain/run";
import { TerminalScreen } from "@/domain/TerminalScreen";
import type { GameSessionPort } from "./ports/GameEngine";

/** Ce que l'interface montre d'une partie. */
export interface GameView {
  readonly screen: TerminalScreen;
  readonly prompt: string;
  readonly state: RunState;
  readonly history: readonly string[];
  /** Dernier indice, tant que son objectif est l'objectif courant. */
  readonly hint: Hint | null;
}

const currentObjective = (state: RunState) => state.objectives.find((objective) => objective.current)?.id;

/**
 * Partie ouverte dans le moteur. Garde une copie du journal et de l'affichage après chaque action, mise à jour
 * seulement quand le moteur a tout rendu : s'il s'arrête en route, `record` et `view` restent ceux d'avant.
 */
export class Game {
  readonly #session: GameSessionPort;
  #record: RunRecord;
  #view: GameView;

  constructor(session: GameSessionPort, startedAt: string) {
    this.#session = session;
    const actions = session.actions();
    this.#record = { startedAt, actions };
    this.#view = {
      screen: TerminalScreen.fromTranscript(session.transcript()),
      prompt: session.prompt(),
      state: session.state(),
      history: commandHistory(actions),
      hint: null,
    };
  }

  get record(): RunRecord {
    return this.#record;
  }

  get view(): GameView {
    return this.#view;
  }

  execute(line: string): void {
    const output = this.#session.execute(line);
    const { prompt, screen, hint } = this.#view;
    this.#refresh(screen.withEntry({ prompt, line, output }), hint);
  }

  requestHint(): void {
    const hint = this.#session.requestHint();
    this.#refresh(this.#view.screen, hint);
  }

  /** Ligne affichée sans être exécutée. */
  showLine(text: string): void {
    this.#view = { ...this.#view, screen: this.#view.screen.withPrompt(this.#view.prompt, text) };
  }

  clearScreen(): void {
    this.#view = { ...this.#view, screen: this.#view.screen.cleared() };
  }

  free(): void {
    this.#session.free();
  }

  #refresh(screen: TerminalScreen, hint: Hint | null): void {
    const actions = this.#session.actions();
    const prompt = this.#session.prompt();
    const state = this.#session.state();
    const isSameObjective = currentObjective(state) === currentObjective(this.#view.state);
    this.#record = { ...this.#record, actions };
    this.#view = { screen, prompt, state, history: commandHistory(actions), hint: isSameObjective ? hint : null };
  }
}
