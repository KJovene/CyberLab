import type { RunKey, RunRecord } from "@/domain/run";
import { OtherPlayerError, SignedOutError } from "./errors";
import { Observable } from "./Observable";
import type { RunGateway, SaveResult } from "./ports/RunGateway";
import type { Timer } from "./ports/Timer";
import { TrackedRun, type Version } from "./TrackedRun";

/** `unavailable` : panne passagère, un nouvel essai est prévu. Les autres noms sont ceux de `SaveResult`. */
export type SyncFailure = "unavailable" | "invalid" | "tooLong" | "tooHeavy" | "restarted" | "otherPlayer" | "resetFailed";

/** État affiché de la sauvegarde. Une erreur le reste jusqu'à la sauvegarde réussie, nouveaux essais compris. */
export type SyncState = { status: "idle" | "saving" | "saved" | "expired" } | { status: "error"; reason: SyncFailure };

const CONCURRENT_RETRY_MS = 400;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 30_000;

/**
 * Sauvegarde automatique de la partie d'un joueur pour une mission. Envoie toujours la partie entière, une requête à la
 * fois ; ce qui change pendant un envoi part ensuite, dans sa version la plus récente. Une panne passagère est réessayée
 * toute seule. Survit à l'écran de la mission : ce qui n'est pas enregistré reste ici, et les essais continuent.
 */
export class RunSynchronizer extends Observable {
  readonly key: RunKey;
  readonly #gateway: RunGateway;
  readonly #timer: Timer;
  #run: TrackedRun | null = null;
  #onStartedAt: (startedAt: string) => void = () => {};
  /** « Recommencer » en cours : rien ne part entre-temps. */
  #resetting: Promise<SyncState | null> | null = null;
  #state: SyncState = { status: "idle" };
  #cancelRetry: () => void = () => {};

  constructor(key: RunKey, gateway: RunGateway, timer: Timer) {
    super();
    this.key = key;
    this.#gateway = gateway;
    this.#timer = timer;
  }

  get state(): SyncState {
    return this.#state;
  }

  /** Partie que le serveur n'a pas encore, plus récente que la sienne ; sinon `null`. */
  async unsavedRun(): Promise<RunRecord | null> {
    await this.#resetting;
    return this.#run?.isUnsaved ? this.#run.latest.record : null;
  }

  /**
   * Suit la partie ouverte à l'écran : neuve, lue sur le serveur, ou rendue par `unsavedRun`. `onStartedAt` reçoit le
   * début retenu par le serveur quand il diffère : la partie doit être rejouée avec lui.
   */
  start(record: RunRecord, onStartedAt: (startedAt: string) => void): void {
    this.#onStartedAt = onStartedAt;
    if (this.#run?.isUnsaved) {
      this.retry();
      return;
    }
    this.#run = new TrackedRun(record);
    this.#setState({ status: "idle" });
  }

  /** Partie après une action, à enregistrer si elle a changé : une ligne annulée par le moteur ne provoque aucun envoi. */
  schedule(record: RunRecord): void {
    if (this.#run?.update(record)) this.retry();
  }

  /** Envoie ce qui reste à enregistrer, sans attendre l'essai prévu. */
  retry(): void {
    const run = this.#run;
    if (!run || run.sending || !this.#mustSend(run)) return;
    this.#cancelRetry();
    run.sending = this.#sendLatest(run);
  }

  /** La page est masquée ou se ferme : tout ce qui n'est pas parti part maintenant, même à côté d'un envoi en cours. */
  flush(): void {
    this.retry();
    const run = this.#run;
    if (!run || run.latest === run.sent || !this.#mustSend(run)) return;
    // Au mieux : si la page reste ouverte, l'envoi en cours est suivi de celui-ci comme d'habitude, qui fait foi.
    const beside = this.#save(run).then(({ version, result }) => {
      if (result.kind === "restarted" || result.kind === "otherPlayer") this.#receive(run, version, result);
    });
    run.beside = Promise.all([run.beside, beside]);
  }

  /** Efface la partie enregistrée, après les envois en cours. En cas d'échec, renvoie `false` et le suivi reprend. */
  async reset(): Promise<boolean> {
    this.#resetting = this.#erase();
    const failure = await this.#resetting;
    this.#resetting = null;
    if (!failure) return true;
    this.retry();
    await this.#run?.sending;
    this.#setState(failure);
    return false;
  }

  /** Renvoie l'échec à afficher, ou `null`. */
  async #erase(): Promise<SyncState | null> {
    const run = this.#run;
    await Promise.all([run?.sending, run?.beside]);
    try {
      await this.#gateway.reset(this.key);
      run?.close();
      return null;
    } catch (error) {
      if (error instanceof SignedOutError) return { status: "expired" };
      if (!(error instanceof OtherPlayerError)) return { status: "error", reason: "resetFailed" };
      run?.close();
      return { status: "error", reason: "otherPlayer" };
    }
  }

  #mustSend(run: TrackedRun): boolean {
    return run.canBeSent && this.#resetting === null;
  }

  async #save(run: TrackedRun): Promise<{ version: Version; result: SaveResult }> {
    const version = run.latest;
    run.sent = version;
    return { version, result: await this.#gateway.save(this.key, version.record) };
  }

  async #sendLatest(run: TrackedRun): Promise<void> {
    let canContinue = true;
    while (canContinue && this.#mustSend(run)) {
      if (this.#state.status === "idle" || this.#state.status === "saved") this.#setState({ status: "saving" });
      const { version, result } = await this.#save(run);
      canContinue = this.#receive(run, version, result);
    }
    run.sending = null;
  }

  /** Suite à donner à une réponse ; `false` : l'envoi attend le prochain essai, la prochaine commande ou une reconnexion. */
  #receive(run: TrackedRun, version: Version, result: SaveResult): boolean {
    if (run.isClosed) return false;
    switch (result.kind) {
      case "saved":
        run.markSaved(version);
        if (result.startedAt !== version.record.startedAt) {
          run.adoptStart(result.startedAt);
          if (this.#resetting === null) this.#onStartedAt(result.startedAt);
        }
        if (!run.isUnsaved) this.#setState({ status: "saved" });
        return true;
      case "signedOut":
        this.#setState({ status: "expired" });
        return false;
      case "concurrent":
        if (run.failures === 0) this.#retryIn(run, CONCURRENT_RETRY_MS);
        else this.#retryLater(run, 0);
        return false;
      case "unavailable":
        this.#retryLater(run, result.retryAfterMs);
        return false;
      case "restarted":
      case "otherPlayer":
        run.close();
        break;
      case "invalid":
      case "tooLong":
      case "tooHeavy":
        run.markRefused(version);
    }
    this.#setState({ status: "error", reason: result.kind });
    return true;
  }

  #retryLater(run: TrackedRun, atLeastMs: number): void {
    this.#setState({ status: "error", reason: "unavailable" });
    this.#retryIn(run, Math.max(atLeastMs, Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** run.failures)));
  }

  #retryIn(run: TrackedRun, delayMs: number): void {
    run.failures++;
    this.#cancelRetry = this.#timer.after(delayMs, () => this.retry());
  }

  #setState(state: SyncState): void {
    if (JSON.stringify(state) === JSON.stringify(this.#state)) return;
    this.#state = state;
    this.notify();
  }
}
