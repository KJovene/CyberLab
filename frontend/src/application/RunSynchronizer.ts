import type { RunRecord } from "@/domain/run";
import { SignedOutError } from "./errors";
import { Observable } from "./Observable";
import type { RunGateway, SaveResult } from "./ports/RunGateway";
import type { Timer } from "./ports/Timer";

export type SyncFailure = "unreachable" | "busy" | "invalid" | "tooLong" | "tooHeavy" | "restarted" | "resetFailed";

/** État affiché de la sauvegarde. Une erreur le reste jusqu'à la sauvegarde réussie, nouveaux essais compris. */
export type SyncState = { status: "idle" | "saving" | "saved" | "expired" } | { status: "error"; reason: SyncFailure };

const CONCURRENT_RETRY_MS = 400;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 30_000;

/** Partie à un instant donné ; `json` : son journal, pour savoir s'il a changé. */
interface Version {
  readonly record: RunRecord;
  readonly json: string;
}

const versionOf = (record: RunRecord): Version => ({ record, json: JSON.stringify(record.actions) });

/** Partie suivie, de `start` à `stop`. */
interface TrackedRun {
  readonly missionId: string;
  readonly onStartedAt: (startedAt: string) => void;
  latest: Version;
  /** Dernier journal connu du serveur. */
  savedJson: string;
  sending: Promise<void> | null;
  /** Échecs passagers de suite. */
  failures: number;
  /** `suspended` : « Recommencer » en cours ; `closed` : effacée ou recommencée ailleurs, plus rien n'est envoyé. */
  mode: "active" | "suspended" | "closed";
}

const isUnsaved = (run: TrackedRun) => run.latest.json !== run.savedJson;

/**
 * Sauvegarde automatique d'une partie : envoie toujours la partie entière, une requête à la fois. Ce qui change
 * pendant un envoi part ensuite, dans sa version la plus récente. Une panne passagère est réessayée toute seule.
 */
export class RunSynchronizer extends Observable {
  readonly #gateway: RunGateway;
  readonly #timer: Timer;
  #run: TrackedRun | null = null;
  #state: SyncState = { status: "idle" };
  #cancelRetry: () => void = () => {};

  constructor(gateway: RunGateway, timer: Timer) {
    super();
    this.#gateway = gateway;
    this.#timer = timer;
  }

  get state(): SyncState {
    return this.#state;
  }

  /**
   * Suit une partie que le serveur connaît déjà, ou une partie neuve. `onStartedAt` reçoit le début retenu par le
   * serveur quand il diffère : la partie doit être rejouée avec lui, puis confiée de nouveau à `schedule`.
   */
  start(missionId: string, record: RunRecord, onStartedAt: (startedAt: string) => void): void {
    this.stop();
    const latest = versionOf(record);
    this.#run = { missionId, onStartedAt, latest, savedJson: latest.json, sending: null, failures: 0, mode: "active" };
    this.#setState({ status: "idle" });
  }

  /** Nouvel état de la partie, à enregistrer. */
  schedule(record: RunRecord): void {
    if (!this.#run) return;
    this.#run.latest = versionOf(record);
    this.#send(this.#run);
  }

  /** Le réseau est revenu : n'attend pas l'essai prévu. */
  retry(): void {
    if (this.#run) this.#send(this.#run);
  }

  /** La page est masquée ou se ferme : envoie ce qui reste dans une requête qui lui survit. */
  flush(): void {
    if (this.#run) this.#send(this.#run, true);
  }

  /** Fin du suivi, après un dernier envoi s'il reste quelque chose à enregistrer. */
  stop(): void {
    this.flush();
    this.#cancelRetry();
    this.#run = null;
  }

  /** Efface la partie enregistrée, après l'envoi en cours. En cas d'échec, renvoie `false` et le suivi reprend. */
  async reset(missionId: string): Promise<boolean> {
    const run = this.#run;
    this.#cancelRetry();
    if (run?.mode === "active") run.mode = "suspended";
    await run?.sending;
    try {
      await this.#gateway.reset(missionId);
    } catch (error) {
      if (run?.mode === "suspended") {
        run.mode = "active";
        this.#send(run);
        await run.sending;
      }
      this.#setState(error instanceof SignedOutError ? { status: "expired" } : { status: "error", reason: "resetFailed" });
      return false;
    }
    if (run) run.mode = "closed";
    return true;
  }

  #send(run: TrackedRun, leaving = false): void {
    if (run.mode !== "active" || run.sending || !isUnsaved(run)) return;
    this.#cancelRetry();
    run.sending = this.#sendLatest(run, leaving);
  }

  async #sendLatest(run: TrackedRun, leaving: boolean): Promise<void> {
    let sent: Version;
    let mustWait: boolean;
    do {
      sent = run.latest;
      if (this.#state.status !== "error" && this.#state.status !== "expired") this.#show(run, { status: "saving" });
      const { startedAt, actions } = sent.record;
      const result = await this.#gateway.save(run.missionId, startedAt, actions, { leaving });
      mustWait = this.#receive(run, sent, result);
    } while (!mustWait && run.mode === "active" && run.latest !== sent && isUnsaved(run));
    run.sending = null;
  }

  /** Suite à donner à une réponse ; `true` : inutile d'insister, l'envoi attend le prochain essai ou la prochaine commande. */
  #receive(run: TrackedRun, sent: Version, result: SaveResult): boolean {
    switch (result.kind) {
      case "saved":
        run.savedJson = sent.json;
        run.failures = 0;
        if (this.#run === run && run.mode === "active" && result.startedAt !== sent.record.startedAt) run.onStartedAt(result.startedAt);
        this.#show(run, isUnsaved(run) ? { status: "saving" } : { status: "saved" });
        return false;
      case "signedOut":
        this.#show(run, { status: "expired" });
        return true;
      case "concurrent":
        if (run.failures === 0) this.#retryLater(run, CONCURRENT_RETRY_MS);
        else this.#fail(run, "unreachable");
        return true;
      case "busy":
        this.#fail(run, "busy", result.retryAfterMs ?? 0);
        return true;
      case "unreachable":
        this.#fail(run, "unreachable");
        return true;
      case "restarted":
        run.mode = "closed";
        this.#show(run, { status: "error", reason: result.kind });
        return false;
      case "invalid":
      case "tooLong":
      case "tooHeavy":
        this.#show(run, { status: "error", reason: result.kind });
        return false;
    }
  }

  #fail(run: TrackedRun, reason: SyncFailure, atLeastMs = 0): void {
    this.#show(run, { status: "error", reason });
    this.#retryLater(run, Math.max(atLeastMs, Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** run.failures)));
  }

  #retryLater(run: TrackedRun, delayMs: number): void {
    run.failures++;
    if (this.#run === run && run.mode === "active") this.#cancelRetry = this.#timer.after(delayMs, () => this.#send(run));
  }

  /** État d'une partie qui n'est plus suivie : ignoré. */
  #show(run: TrackedRun, state: SyncState): void {
    if (this.#run === run) this.#setState(state);
  }

  #setState(state: SyncState): void {
    if (JSON.stringify(state) === JSON.stringify(this.#state)) return;
    this.#state = state;
    this.notify();
  }
}
