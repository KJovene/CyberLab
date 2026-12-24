import type { ExecOutput, Hint, RunState } from "@/domain/generated";
import type { RunRecord } from "@/domain/run";
import { TerminalScreen } from "@/domain/TerminalScreen";
import type { GameSessionPort } from "./ports/GameEngine";

/** Ce que l'interface montre d'une partie. */
export interface GameView {
  readonly screen: TerminalScreen;
  readonly prompt: string;
  /** La prochaine ligne est un mot de passe : la saisie ne se montre pas. */
  readonly isInputMasked: boolean;
  readonly state: RunState;
  readonly history: readonly string[];
  /** Dernier indice, tant que son objectif est l'objectif courant. */
  readonly hint: Hint | null;
}

/** Code d'un programme arrêté par Ctrl+C. */
const INTERRUPTED = 130;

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
    this.#record = { startedAt, actions: session.actions() };
    this.#view = {
      screen: TerminalScreen.fromTranscript(session.transcript()),
      prompt: session.prompt(),
      isInputMasked: session.isInputMasked(),
      state: session.state(),
      history: session.history(),
      hint: null,
    };
  }

  get record(): RunRecord {
    return this.#record;
  }

  get view(): GameView {
    return this.#view;
  }

  /** Ce que l'écran montre d'une saisie : rien si c'est un mot de passe. */
  echo(typed: string): string {
    return this.#view.isInputMasked ? "" : typed;
  }

  execute(line: string): void {
    this.#showOutput(this.echo(line), this.#session.execute(line));
  }

  /** Ctrl+C : arrête le programme qui attend une ligne ; sans lui, `typed`, la saisie abandonnée, est seulement affichée. */
  interrupt(typed: string): void {
    const output = this.#session.interrupt();
    const line = `${this.echo(typed)}^C`;
    if (output.exitCode === INTERRUPTED) this.#showOutput(line, output);
    else this.showLine(line);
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

  #showOutput(line: string, output: ExecOutput): void {
    const { prompt, screen, hint } = this.#view;
    this.#refresh(screen.withEntry({ prompt, line, output }), hint);
  }

  #refresh(screen: TerminalScreen, hint: Hint | null): void {
    const actions = this.#session.actions();
    const prompt = this.#session.prompt();
    const isInputMasked = this.#session.isInputMasked();
    const state = this.#session.state();
    const history = this.#session.history();
    const isSameObjective = currentObjective(state) === currentObjective(this.#view.state);
    this.#record = { ...this.#record, actions };
    this.#view = { screen, prompt, isInputMasked, state, history, hint: isSameObjective ? hint : null };
  }
}
