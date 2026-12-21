import type { RunRecord, SavedRun } from "@/domain/run";
import { Game, type GameView } from "./Game";
import { Observable } from "./Observable";
import type { Clock } from "./ports/Clock";
import type { GameEngine } from "./ports/GameEngine";
import type { RunSynchronizer, SyncState } from "./RunSynchronizer";

/** Ce que l'écran de mission affiche. */
export type MissionSnapshot =
  | { phase: "loading" }
  /** Le moteur ne répond plus, ou n'a pas pu être chargé : il faut recharger la page. */
  | { phase: "failed" }
  /** La partie enregistrée n'a pas pu être relue : elle reste intacte tant que le joueur ne recommence pas. */
  | { phase: "unreadable"; sync: SyncState }
  | {
      phase: "playing";
      game: GameView;
      sync: SyncState;
      /** Change à chaque nouvelle partie. */
      runKey: number;
      /** Le moteur s'est arrêté sur la dernière action ; la partie a été restaurée sans elle. */
      engineStopped: boolean;
    };

/** Fait jouer une mission : relie le moteur, la sauvegarde et l'écran, et survit à un arrêt du moteur. */
export class MissionPlayer extends Observable {
  readonly #engine: GameEngine;
  readonly #sync: RunSynchronizer;
  readonly #clock: Clock;
  #missionId = "";
  /** `null` : rien d'ouvert, ou moteur en train de redémarrer. */
  #game: Game | null = null;
  #runKey = 0;
  /** Change à l'ouverture et à la fermeture : la suite d'une attente commencée avant est abandonnée. */
  #visit = 0;
  #snapshot: MissionSnapshot = { phase: "loading" };

  constructor(engine: GameEngine, sync: RunSynchronizer, clock: Clock) {
    super();
    this.#engine = engine;
    this.#sync = sync;
    this.#clock = clock;
    sync.subscribe(() => this.#refreshSync());
  }

  /** Le même objet tant que rien n'a changé. */
  readonly getSnapshot = (): MissionSnapshot => this.#snapshot;

  async open(missionId: string, saved: SavedRun | null): Promise<void> {
    const visit = ++this.#visit;
    this.#missionId = missionId;
    this.#show({ phase: "loading" });
    try {
      await this.#engine.load();
      if (visit !== this.#visit) return;
      if (saved === null) this.#startNew();
      else if (!saved.readable) this.#showUnreadable();
      else await this.#resume(saved);
    } catch (error) {
      if (visit === this.#visit) this.#showFailure(error);
    }
  }

  /** Libère la partie, après une dernière sauvegarde si nécessaire. */
  close(): void {
    this.#visit++;
    this.#sync.stop();
    this.#game?.free();
    this.#game = null;
    this.#show({ phase: "loading" });
  }

  execute(line: string): void {
    // Le moteur ignore une ligne vide ; le terminal la montre.
    if (line.trim() === "") this.#changeScreen((game) => game.showLine(line));
    else this.#play((game) => game.execute(line), line);
  }

  requestHint(): void {
    this.#play((game) => game.requestHint());
  }

  /** Ctrl+C : la ligne en cours de saisie est affichée, pas exécutée. */
  abandon(line: string): void {
    this.#changeScreen((game) => game.showLine(`${line}^C`));
  }

  clearScreen(): void {
    this.#changeScreen((game) => game.clearScreen());
  }

  /** Efface la partie enregistrée et en commence une neuve ; en cas d'échec, rien ne change. */
  async restart(): Promise<void> {
    const visit = this.#visit;
    if (!(await this.#sync.reset(this.#missionId)) || visit !== this.#visit) return;
    this.#game?.free();
    this.#game = null;
    try {
      this.#startNew();
    } catch (error) {
      this.#showFailure(error);
    }
  }

  saveBeforeLeaving(): void {
    this.#sync.flush();
  }

  retrySave(): void {
    this.#sync.retry();
  }

  #startNew(): void {
    const startedAt = this.#clock.now().toISOString();
    this.#begin(new Game(this.#engine.create(this.#missionId, startedAt), startedAt));
  }

  async #resume(saved: RunRecord): Promise<void> {
    const visit = this.#visit;
    let game: Game;
    try {
      game = this.#restore(saved);
    } catch (error) {
      // Recharger la page donnerait le même résultat : seul le joueur peut choisir de recommencer.
      console.error(error);
      await this.#engine.reset();
      if (visit === this.#visit) this.#showUnreadable();
      return;
    }
    this.#begin(game);
  }

  #restore({ startedAt, actions }: RunRecord): Game {
    return new Game(this.#engine.restore(this.#missionId, startedAt, actions), startedAt);
  }

  #begin(game: Game): void {
    this.#game = game;
    this.#runKey++;
    this.#sync.start(this.#missionId, game.record, (startedAt) => this.#rebase(startedAt));
    this.#showGame(game);
  }

  /** Action jouée par le moteur. `line` : ce que le joueur a tapé, à remontrer si le moteur s'arrête dessus. */
  #play(action: (game: Game) => void, line?: string): void {
    const game = this.#game;
    if (!game) return;
    try {
      action(game);
    } catch (error) {
      void this.#recover(game.record, error, line);
      return;
    }
    this.#sync.schedule(game.record);
    this.#showGame(game);
  }

  #changeScreen(change: (game: Game) => void): void {
    if (!this.#game) return;
    change(this.#game);
    this.#showGame(this.#game);
  }

  /** Le serveur a retenu un autre début : la partie est rejouée avec lui, pour donner les mêmes résultats que lui. */
  #rebase(startedAt: string): void {
    const previous = this.#game;
    if (!previous) return;
    const record = { ...previous.record, startedAt };
    try {
      this.#game = this.#restore(record);
      previous.free();
    } catch (error) {
      void this.#recover(record, error);
      return;
    }
    this.#sync.schedule(record);
    this.#showGame(this.#game);
  }

  /** Moteur arrêté : repart d'un moteur neuf avec le dernier journal connu, sans rejouer l'action fautive. */
  async #recover(record: RunRecord, cause: unknown, line?: string): Promise<void> {
    console.error(cause);
    const visit = this.#visit;
    // Jamais libérée : une partie arrêtée ne répond plus.
    this.#game = null;
    try {
      await this.#engine.reset();
      if (visit !== this.#visit) return;
      const game = this.#restore(record);
      if (line !== undefined) game.showLine(line);
      this.#game = game;
      this.#sync.schedule(record);
      this.#showGame(game, true);
    } catch (error) {
      if (visit === this.#visit) this.#showFailure(error);
    }
  }

  #showGame(game: Game, engineStopped = false): void {
    this.#show({ phase: "playing", game: game.view, sync: this.#sync.state, runKey: this.#runKey, engineStopped });
  }

  #showUnreadable(): void {
    this.#show({ phase: "unreadable", sync: this.#sync.state });
  }

  #showFailure(error: unknown): void {
    console.error(error);
    this.#game = null;
    this.#show({ phase: "failed" });
  }

  #refreshSync(): void {
    if ("sync" in this.#snapshot) this.#show({ ...this.#snapshot, sync: this.#sync.state });
  }

  #show(snapshot: MissionSnapshot): void {
    this.#snapshot = snapshot;
    this.notify();
  }
}
