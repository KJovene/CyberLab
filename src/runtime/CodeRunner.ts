import {
  EXIT_INTERRUPTED,
  isWorkerMessage,
  SIGINT,
  type Lang,
  type MainToWorker,
  type NetCall,
  type NetResult,
  type WorkerToMain,
} from "./protocol";
import { cancelSyncChannel, createSyncBuffer, serveSyncChannel } from "./sync-channel";

export type RunnerStatus = "idle" | "loading" | "running";

export type RunOptions = {
  lang: Lang;
  code: string;
  /** Nom du fichier (tracebacks Python, `__file__`). */
  file: string;
  /** Réseau simulé (mission, `fetch` des scripts JS) ; `null` dans l'Atelier. */
  network: ((call: NetCall) => NetResult) | null;
  onStdout(text: string): void;
  onStderr(text: string): void;
  /** Saisie demandée par `input()` ; la saisie est ensuite écrite dans la sortie, comme dans un terminal. */
  onInputRequest(prompt: string): Promise<string>;
};

/** Sous-ensemble de `Worker` utilisé (remplaçable dans les tests). */
export type WorkerLike = {
  postMessage(msg: MainToWorker): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<unknown>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
};

type Slot = {
  lang: Lang;
  worker: WorkerLike;
  sync: SharedArrayBuffer;
  interrupt: Int32Array;
  ready: boolean;
  serve: (seq: number, payload: unknown) => void;
};

type ActiveRun = {
  runId: number;
  opts: RunOptions;
  slot: Slot;
  resolve: (result: { exitCode: number }) => void;
  stopTimer: ReturnType<typeof setTimeout> | null;
};

const LANG_NAMES: Record<Lang, string> = { python: "Python", js: "JavaScript" };

/** Délai laissé à Python pour rendre la main après `KeyboardInterrupt` avant de terminer le worker. */
const STOP_GRACE_MS = 1000;

const OFFLINE: NetResult = {
  ok: false,
  error: "unreachable",
  message: "Le réseau simulé n'existe que pendant une mission.",
};

/** Le gestionnaire réseau (moteur) a levé une exception : bogue du simulateur, pas une machine injoignable. */
const internalNetError = (err: unknown): NetResult => ({
  ok: false,
  error: "limit",
  message: `CyberLab : erreur interne du réseau simulé (${err instanceof Error ? err.message : String(err)})`,
});

/** Pas de réseau en dehors d'une exécution en cours (requête tardive d'un rappel du script). */
class NoActiveRunError extends Error {}

/** Vrai si la page est isolée (COOP/COEP) : `SharedArrayBuffer` disponible pour les workers. */
export function isCodeRunnerSupported(): boolean {
  return (
    typeof crossOriginIsolated !== "undefined" &&
    crossOriginIsolated === true &&
    typeof SharedArrayBuffer !== "undefined"
  );
}

function defaultCreateWorker(lang: Lang): WorkerLike {
  // Chemins littéraux : le bundler compile chaque worker séparément. Turbopack en fait des workers
  // classiques malgré `type: "module"` (voir importPyodide dans python.worker.ts).
  return lang === "python"
    ? new Worker(new URL("./python.worker.ts", import.meta.url), { type: "module" })
    : new Worker(new URL("./js.worker.ts", import.meta.url), { type: "module" });
}

/**
 * Exécute du Python (Pyodide) ou du JavaScript dans un Web Worker, un à la fois.
 * Les workers sont créés à la demande (Python : premier `run`, avec l'état `loading`), puis réutilisés ;
 * « Arrêter » interrompt Python (`KeyboardInterrupt`) ou termine le worker, recréé au `run` suivant.
 */
export class CodeRunner {
  status: RunnerStatus = "idle";
  onStatus: ((status: RunnerStatus) => void) | null = null;

  private readonly createWorker: (lang: Lang) => WorkerLike;
  private readonly slots: Partial<Record<Lang, Slot>> = {};
  private current: ActiveRun | null = null;
  private lastRunId = 0;

  constructor(options: { createWorker?: (lang: Lang) => WorkerLike } = {}) {
    this.createWorker = options.createWorker ?? defaultCreateWorker;
  }

  /** `SharedArrayBuffer` exige l'isolation cross-origin (en-têtes COOP/COEP). */
  isSupported(): boolean {
    return isCodeRunnerSupported();
  }

  run(opts: RunOptions): Promise<{ exitCode: number }> {
    if (this.current) return Promise.reject(new Error("Une exécution est déjà en cours."));
    if (!this.isSupported()) {
      opts.onStderr(`${LANG_NAMES[opts.lang]} n'est pas disponible sur cette page (isolation cross-origin absente).`);
      return Promise.resolve({ exitCode: 1 });
    }
    return new Promise((resolve) => {
      const slot = this.slots[opts.lang] ?? this.spawn(opts.lang);
      this.current = { runId: ++this.lastRunId, opts, slot, resolve, stopTimer: null };
      if (slot.ready) this.start(slot);
      else this.setStatus("loading");
    });
  }

  /** Arrête l'exécution en cours (sans effet sinon). */
  stop(): void {
    const run = this.current;
    if (!run || run.stopTimer !== null) return;
    const { slot } = run;
    if (slot.lang !== "python" || !slot.ready) {
      this.kill(slot);
      if (slot.ready) run.opts.onStderr("\nExécution arrêtée.\n");
      this.finish(EXIT_INTERRUPTED);
      return;
    }
    // KeyboardInterrupt au prochain contrôle de Python ; réveille une attente de saisie (input()).
    Atomics.store(slot.interrupt, 0, SIGINT);
    cancelSyncChannel(slot.sync);
    run.stopTimer = setTimeout(() => {
      if (this.current !== run) return;
      this.kill(slot);
      run.opts.onStderr("\nExécution arrêtée (le script ne rendait pas la main).\n");
      this.finish(EXIT_INTERRUPTED);
    }, STOP_GRACE_MS);
  }

  /** Termine les workers (démontage de la page). */
  dispose(): void {
    for (const slot of Object.values(this.slots)) if (slot) this.kill(slot);
    if (this.current) this.finish(EXIT_INTERRUPTED);
  }

  private spawn(lang: Lang): Slot {
    const worker = this.createWorker(lang);
    const sync = createSyncBuffer();
    const interruptBuffer = new SharedArrayBuffer(4);
    const slot: Slot = {
      lang,
      worker,
      sync,
      interrupt: new Int32Array(interruptBuffer),
      ready: false,
      serve: serveSyncChannel(sync, (payload) => this.handleSyncRequest(slot, payload as WorkerToMain)),
    };
    worker.onmessage = (e) => this.handleMessage(slot, e.data);
    worker.onerror = (e) => {
      e.preventDefault?.();
      this.kill(slot);
      if (this.current?.slot === slot) {
        this.current.opts.onStderr(`Impossible de lancer ${LANG_NAMES[lang]} : ${e.message || "erreur du worker"}.\n`);
        this.finish(1);
      }
    };
    worker.postMessage({ type: "init", sync, interrupt: interruptBuffer });
    this.slots[lang] = slot;
    return slot;
  }

  private start(slot: Slot): void {
    const { opts, runId } = this.current!;
    Atomics.store(slot.interrupt, 0, 0);
    this.setStatus("running");
    slot.worker.postMessage({
      type: "run",
      runId,
      lang: opts.lang,
      code: opts.code,
      file: opts.file,
      network: opts.network !== null,
    });
  }

  private handleMessage(slot: Slot, msg: unknown): void {
    // Le worker exécute le code du joueur : ses messages sont validés, jamais supposés bien formés.
    if (!isWorkerMessage(msg)) return;
    if (msg.type === "ready") {
      slot.ready = true;
      if (this.current?.slot === slot) this.start(slot);
      return;
    }
    // Toujours répondre au canal synchrone (erreur si l'exécution est finie ou la requête inconnue) :
    // sinon un rappel tardif qui appelle input() laisserait le worker bloqué pour toujours.
    if (msg.type === "input-request" || msg.type === "net") {
      // Réseau : JavaScript seulement, réponse asynchrone (message `net-result`, sans `Atomics.wait`).
      // Python n'a pas de réseau (V1) : sa requête `net` reçoit une erreur par le canal synchrone.
      if (slot.lang === "js") {
        if (msg.type === "net") this.answerNet(slot, msg);
      } else slot.serve(msg.seq, msg);
      return;
    }
    const run = this.current;
    if (run?.slot !== slot) return; // message tardif d'une exécution terminée
    // Échec de chargement (avant `ready`) : pas encore d'exécution côté worker (runId 0).
    const loadFailure = msg.type === "done" && !slot.ready;
    if (msg.runId !== run.runId && !loadFailure) return;
    switch (msg.type) {
      case "stdout":
        run.opts.onStdout(msg.text);
        break;
      case "stderr":
        run.opts.onStderr(msg.text);
        break;
      case "done":
        if (msg.error !== undefined) {
          run.opts.onStderr(
            slot.ready ? `${msg.error}\n` : `Impossible de charger ${LANG_NAMES[slot.lang]} : ${msg.error}\n`,
          );
        }
        // JS : worker neuf à chaque exécution (minuteurs, variables globales, écouteurs ne survivent pas).
        if (!slot.ready || slot.lang === "js") this.kill(slot);
        this.finish(msg.exitCode);
        break;
    }
  }

  /** Exécution à laquelle appartient la requête d'un worker (sinon : exécution terminée). */
  private activeRun(slot: Slot, runId: number): ActiveRun {
    const run = this.current;
    if (run?.slot !== slot || run.runId !== runId) throw new NoActiveRunError("Aucune exécution en cours.");
    return run;
  }

  /** Requête du canal synchrone (Python) : seulement `input()`. */
  private async handleSyncRequest(slot: Slot, msg: WorkerToMain): Promise<unknown> {
    if (msg.type !== "input-request") throw new Error(`Requête non prise en charge : ${msg.type}`);
    const run = this.activeRun(slot, msg.runId);
    const value = await run.opts.onInputRequest(msg.prompt);
    if (this.current === run) run.opts.onStdout(`${msg.prompt}${value}\n`);
    return value;
  }

  /** Répond toujours (échec compris) : sinon la promesse de `fetch` resterait en attente côté worker. */
  private answerNet(slot: Slot, msg: Extract<WorkerToMain, { type: "net" }>): void {
    let result: NetResult;
    try {
      const run = this.activeRun(slot, msg.runId);
      result = run.opts.network ? run.opts.network(msg.call) : OFFLINE;
    } catch (err) {
      if (err instanceof NoActiveRunError) result = { ok: false, error: "unreachable", message: err.message };
      else {
        // Exception du moteur : visible pendant le développement, signalée comme telle au script.
        if (process.env.NODE_ENV !== "production") console.error("Réseau simulé : exception du gestionnaire", err);
        result = internalNetError(err);
      }
    }
    if (this.slots[slot.lang] === slot) {
      slot.worker.postMessage({ type: "net-result", runId: msg.runId, seq: msg.seq, result });
    }
  }

  private kill(slot: Slot): void {
    slot.worker.onmessage = null;
    slot.worker.onerror = null;
    slot.worker.terminate();
    if (this.slots[slot.lang] === slot) delete this.slots[slot.lang];
  }

  private finish(exitCode: number): void {
    const run = this.current;
    if (!run) return;
    if (run.stopTimer !== null) clearTimeout(run.stopTimer);
    this.current = null;
    this.setStatus("idle");
    run.resolve({ exitCode });
  }

  private setStatus(status: RunnerStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.onStatus?.(status);
  }
}
