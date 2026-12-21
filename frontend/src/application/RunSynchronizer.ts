import type { RunRecord } from "@/domain/run";
import { SignedOutError } from "./errors";
import { Observable } from "./Observable";
import type { RunGateway, SaveResult } from "./ports/RunGateway";
import type { SessionGateway } from "./ports/SessionGateway";
import type { Timer } from "./ports/Timer";

export type SyncFailure =
  /** Panne passagère : un nouvel essai est prévu. */
  | "unavailable"
  | "invalid"
  | "tooLong"
  | "tooHeavy"
  /** Partie recommencée ailleurs. */
  | "restarted"
  /** Un autre joueur s'est connecté. */
  | "otherAccount"
  | "resetFailed";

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

interface TrackedRun {
  latest: Version;
  /** Dernier journal connu du serveur. */
  savedJson: string;
  sending: Promise<void> | null;
  /** Dernière version envoyée, y compris à côté d'un envoi en cours. */
  sent: Version | null;
  /** Version refusée pour de bon : inutile de la renvoyer. */
  refused: Version | null;
  /** Session expirée : le compte est vérifié avant le prochain envoi. */
  mustCheckOwner: boolean;
  /** Échecs passagers de suite. */
  failures: number;
  /** `suspended` : « Recommencer » en cours ; `closed` : effacée ou abandonnée, plus rien n'est envoyé. */
  mode: "active" | "suspended" | "closed";
}

const isUnsaved = (run: TrackedRun) => run.latest.json !== run.savedJson;

/**
 * Sauvegarde automatique de la partie d'un joueur pour une mission. Envoie toujours la partie entière, une requête à la
 * fois ; ce qui change pendant un envoi part ensuite, dans sa version la plus récente. Une panne passagère est réessayée
 * toute seule. Survit à l'écran de la mission : ce qui n'est pas enregistré reste ici, et les essais continuent.
 */
export class RunSynchronizer extends Observable {
  readonly #missionId: string;
  readonly #ownerId: string;
  readonly #gateway: RunGateway;
  readonly #sessions: Pick<SessionGateway, "current">;
  readonly #timer: Timer;
  #run: TrackedRun | null = null;
  #onStartedAt: (startedAt: string) => void = () => {};
  #resetting: Promise<boolean> | null = null;
  #state: SyncState = { status: "idle" };
  #cancelRetry: () => void = () => {};

  constructor(missionId: string, ownerId: string, gateway: RunGateway, sessions: Pick<SessionGateway, "current">, timer: Timer) {
    super();
    this.#missionId = missionId;
    this.#ownerId = ownerId;
    this.#gateway = gateway;
    this.#sessions = sessions;
    this.#timer = timer;
  }

  get missionId(): string {
    return this.#missionId;
  }

  get state(): SyncState {
    return this.#state;
  }

  /** Partie que le serveur n'a pas encore, plus récente que la sienne ; sinon `null`. */
  async unsavedRun(): Promise<RunRecord | null> {
    await this.#resetting;
    const run = this.#run;
    return run && run.mode !== "closed" && isUnsaved(run) ? run.latest.record : null;
  }

  /**
   * Suit la partie ouverte à l'écran : neuve, lue sur le serveur, ou rendue par `unsavedRun`. `onStartedAt` reçoit le
   * début retenu par le serveur quand il diffère : la partie doit être rejouée avec lui.
   */
  start(record: RunRecord, onStartedAt: (startedAt: string) => void): void {
    this.#onStartedAt = onStartedAt;
    const run = this.#run;
    if (run && run.mode !== "closed" && isUnsaved(run)) {
      this.#send(run);
      return;
    }
    const latest = versionOf(record);
    this.#run = { latest, savedJson: latest.json, sending: null, sent: null, refused: null, mustCheckOwner: false, failures: 0, mode: "active" };
    this.#setState({ status: "idle" });
  }

  /** Nouvel état de la partie, à enregistrer. */
  schedule(record: RunRecord): void {
    if (!this.#run) return;
    this.#run.latest = versionOf(record);
    this.#send(this.#run);
  }

  /** Réseau revenu, ou joueur de retour sur la page : n'attend pas l'essai prévu. */
  retry(): void {
    if (this.#run) this.#send(this.#run);
  }

  /** La page est masquée ou se ferme : tout ce qui n'est pas parti part maintenant, même à côté d'un envoi en cours. */
  flush(): void {
    const run = this.#run;
    if (!run?.sending) {
      this.retry();
      return;
    }
    if (run.mode !== "active" || run.mustCheckOwner || run.latest === run.sent || !isUnsaved(run)) return;
    run.sent = run.latest;
    // Au mieux : si la page reste ouverte, l'envoi en cours est suivi de celui-ci comme d'habitude, qui fait foi.
    void this.#save(run.latest).then((result) => {
      if (result.kind === "restarted") this.#close(run, "restarted");
    });
  }

  /** Efface la partie enregistrée, après l'envoi en cours. En cas d'échec, renvoie `false` et le suivi reprend. */
  reset(): Promise<boolean> {
    this.#resetting = this.#erase();
    return this.#resetting;
  }

  /** Ce joueur n'est plus là : rien ne doit partir sous le nom d'un autre. */
  abandon(): void {
    if (this.#run) this.#close(this.#run, "otherAccount");
  }

  async #erase(): Promise<boolean> {
    const run = this.#run;
    if (run?.mode === "active") run.mode = "suspended";
    await run?.sending;
    try {
      await this.#gateway.reset(this.#missionId);
    } catch (error) {
      const isSignedOut = error instanceof SignedOutError;
      if (run?.mode === "suspended") {
        run.mode = "active";
        run.mustCheckOwner ||= isSignedOut;
        if (!isSignedOut) this.#send(run);
        await run.sending;
      }
      this.#setState(isSignedOut ? { status: "expired" } : { status: "error", reason: "resetFailed" });
      return false;
    }
    if (run) run.mode = "closed";
    return true;
  }

  #save({ record }: Version): Promise<SaveResult> {
    return this.#gateway.save(this.#missionId, record.startedAt, record.actions);
  }

  #send(run: TrackedRun): void {
    if (run.mode !== "active" || run.sending || run.latest === run.refused) return;
    if (!isUnsaved(run) && !run.mustCheckOwner) return;
    this.#cancelRetry();
    run.sending = this.#sendLatest(run);
  }

  async #sendLatest(run: TrackedRun): Promise<void> {
    let canContinue = !run.mustCheckOwner || (await this.#checkOwner(run));
    while (canContinue && run.mode === "active" && isUnsaved(run) && run.latest !== run.refused) {
      const version = run.latest;
      run.sent = version;
      if (this.#state.status !== "error" && this.#state.status !== "expired") this.#setState({ status: "saving" });
      canContinue = this.#receive(run, version, await this.#save(version));
    }
    run.sending = null;
  }

  /** La session avait expiré : est-ce bien le même joueur qui s'est reconnecté ? */
  async #checkOwner(run: TrackedRun): Promise<boolean> {
    let userId: string | undefined;
    try {
      userId = (await this.#sessions.current())?.id;
    } catch {
      this.#fail(run);
      return false;
    }
    if (userId === undefined) {
      this.#setState({ status: "expired" });
      return false;
    }
    if (userId !== this.#ownerId) {
      this.#close(run, "otherAccount");
      return false;
    }
    run.mustCheckOwner = false;
    if (!isUnsaved(run)) this.#setState({ status: "saved" });
    return true;
  }

  /** Suite à donner à une réponse ; `false` : l'envoi attend le prochain essai, la prochaine commande ou une reconnexion. */
  #receive(run: TrackedRun, version: Version, result: SaveResult): boolean {
    if (run.mode === "closed") return false;
    switch (result.kind) {
      case "saved":
        run.savedJson = version.json;
        run.failures = 0;
        if (result.startedAt !== version.record.startedAt) this.#adoptStart(run, result.startedAt);
        this.#setState({ status: isUnsaved(run) ? "saving" : "saved" });
        return true;
      case "signedOut":
        run.mustCheckOwner = true;
        this.#setState({ status: "expired" });
        return false;
      case "concurrent":
        if (run.failures === 0) this.#retryLater(run, CONCURRENT_RETRY_MS);
        else this.#fail(run);
        return false;
      case "busy":
        this.#fail(run, result.retryAfterMs ?? 0);
        return false;
      case "unreachable":
        this.#fail(run);
        return false;
      case "restarted":
        this.#close(run, "restarted");
        return false;
      case "invalid":
      case "tooLong":
      case "tooHeavy":
        run.refused = version;
        this.#setState({ status: "error", reason: result.kind });
        return true;
    }
  }

  #adoptStart(run: TrackedRun, startedAt: string): void {
    run.latest = { ...run.latest, record: { ...run.latest.record, startedAt } };
    if (run.mode === "active") this.#onStartedAt(startedAt);
  }

  #close(run: TrackedRun, reason: SyncFailure): void {
    run.mode = "closed";
    this.#setState({ status: "error", reason });
  }

  #fail(run: TrackedRun, atLeastMs = 0): void {
    this.#setState({ status: "error", reason: "unavailable" });
    this.#retryLater(run, Math.max(atLeastMs, Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** run.failures)));
  }

  #retryLater(run: TrackedRun, delayMs: number): void {
    run.failures++;
    this.#cancelRetry = this.#timer.after(delayMs, () => this.#send(run));
  }

  #setState(state: SyncState): void {
    if (JSON.stringify(state) === JSON.stringify(this.#state)) return;
    this.#state = state;
    this.notify();
  }
}
