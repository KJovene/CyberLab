import "server-only";
import { Worker, type ResourceLimits, type WorkerOptions } from "node:worker_threads";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { ReplayRequest, ReplayResponse } from "./protocol";
import type { Replayer, ReplayInput, ReplayResult } from "./replay";

/**
 * Rejeu des sauvegardes isolé dans des workers `node:worker_threads` (défense en profondeur, P7-R13) :
 * une ligne de commande qui ferait exploser le coût du moteur (mémoire, boucle sans fin) fait échouer
 * son worker — la sauvegarde est refusée — sans jamais faire tomber ni bloquer le processus du serveur.
 * La base reste dans le processus principal : le worker ne fait que le rejeu pur (`replay.ts`).
 */

/** Limites de chaque worker : tas V8 (anciennes et jeunes générations) et pile. */
export const REPLAY_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
} as const satisfies ResourceLimits;
/** Délai dur d'un rejeu (en plus du budget coopératif de 3 s) : au-delà, `worker.terminate()`. */
export const REPLAY_HARD_TIMEOUT_MS = 5000;
/** Workers actifs au plus (un rejeu chacun). */
export const MAX_CONCURRENT_REPLAYS = 2;
/** Rejeux en attente au plus ; au-delà, refus immédiat (`ReplayBusyError`, 503). */
export const MAX_QUEUED_REPLAYS = 16;
/** Démarrage d'un worker (chargement du moteur et des missions) au plus ; au-delà, worker arrêté. */
export const REPLAY_STARTUP_TIMEOUT_MS = 20_000;

/** Rejeu arrêté par une limite du worker : mémoire épuisée ou délai dur dépassé. */
export class ReplayAbortedError extends Error {
  readonly reason: "memory" | "timeout";
  constructor(reason: "memory" | "timeout") {
    super(reason === "memory" ? "Rejeu arrêté : mémoire du worker épuisée." : "Rejeu arrêté : délai dépassé.");
    this.name = "ReplayAbortedError";
    this.reason = reason;
  }
}

/** File des rejeux pleine : la sauvegarde est refusée tout de suite (le navigateur réessaie). */
export class ReplayBusyError extends Error {
  constructor() {
    super("File des rejeux pleine.");
    this.name = "ReplayBusyError";
  }
}

/**
 * Worker de production. Forme littérale `new Worker(new URL("./worker.ts", import.meta.url), { … })` :
 * Next (Turbopack) compile `worker.ts` en un chunk « [worker thread] » de `.next/server/chunks/`, tracé
 * dans la sortie `standalone` (donc présent dans l'image Docker) ; sous Vitest, `tsx` charge la source.
 * Le second argument DOIT rester un objet littéral : avec une variable (`new Worker(url, options)`),
 * Turbopack ne reconnaît pas le worker et copie seulement `worker.ts` tel quel (inexécutable).
 */
export function defaultSpawn(options: WorkerOptions): Worker {
  return new Worker(new URL("./worker.ts", import.meta.url), { ...options });
}

export type ReplayPoolOptions = {
  /** Lance un worker avec les options données (limites comprises). Tests : worker hostile. */
  spawn?: (options: WorkerOptions) => Worker;
  maxWorkers?: number;
  maxQueued?: number;
  hardTimeoutMs?: number;
  startupTimeoutMs?: number;
  resourceLimits?: ResourceLimits;
  /**
   * Worker réutilisé d'une sauvegarde à l'autre (défaut, sauf sous `next dev` : un worker neuf par rejeu
   * y charge le code du moteur tel qu'il vient d'être recompilé).
   */
  reuseWorkers?: boolean;
};

export type ReplayPoolStats = {
  /** Workers vivants (au travail, en démarrage ou au repos). */
  workers: number;
  /** Rejeux confiés à un worker. */
  active: number;
  /** Rejeux en attente d'un worker. */
  queued: number;
  spawned: number;
  /** Rejeux terminés par une réponse du worker (résultat ou erreur du moteur). */
  completed: number;
  /** Workers morts (mémoire, délai, plantage). */
  failed: number;
};

type Job = { input: ReplayInput; resolve: (r: ReplayResult) => void; reject: (e: unknown) => void };
type Slot = {
  worker: Worker;
  ready: boolean;
  job: Job | null;
  jobId: number;
  timer: ReturnType<typeof setTimeout> | null;
  startup: ReturnType<typeof setTimeout> | null;
  /** Retiré du pool (mort, arrêté ou retiré) : ses événements suivants sont ignorés. */
  dead: boolean;
};

const isOutOfMemory = (e: unknown) => (e as { code?: unknown } | null)?.code === "ERR_WORKER_OUT_OF_MEMORY";

export class ReplayPool {
  readonly options: Required<ReplayPoolOptions>;
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private nextId = 1;
  private closed = false;
  private readonly counts = { spawned: 0, completed: 0, failed: 0 };

  constructor(opts: ReplayPoolOptions = {}) {
    this.options = {
      spawn: opts.spawn ?? defaultSpawn,
      maxWorkers: opts.maxWorkers ?? MAX_CONCURRENT_REPLAYS,
      maxQueued: opts.maxQueued ?? MAX_QUEUED_REPLAYS,
      hardTimeoutMs: opts.hardTimeoutMs ?? REPLAY_HARD_TIMEOUT_MS,
      startupTimeoutMs: opts.startupTimeoutMs ?? REPLAY_STARTUP_TIMEOUT_MS,
      resourceLimits: opts.resourceLimits ?? REPLAY_RESOURCE_LIMITS,
      reuseWorkers: opts.reuseWorkers ?? process.env.NODE_ENV !== "development",
    };
  }

  /**
   * Rejoue dans un worker. Rejets : `ReplayBudgetError` (budget coopératif), `ReplayAbortedError`
   * (mémoire, délai dur), `ReplayBusyError` (file pleine), `Error` (erreur du moteur, worker planté).
   */
  run(input: ReplayInput): Promise<ReplayResult> {
    return new Promise<ReplayResult>((resolve, reject) => {
      if (this.closed) return reject(new Error("Pool de rejeu fermé."));
      const job: Job = { input, resolve, reject };
      const slot = this.freeSlot();
      if (slot) return this.assign(slot, job);
      if (this.queue.length >= this.options.maxQueued) return reject(new ReplayBusyError());
      this.queue.push(job);
    });
  }

  stats(): ReplayPoolStats {
    let active = 0;
    for (const s of this.slots) if (s.job) active++;
    return { workers: this.slots.size, active, queued: this.queue.length, ...this.counts };
  }

  /** Arrête les workers ; les rejeux en cours ou en attente sont rejetés. */
  async close(): Promise<void> {
    this.closed = true;
    const closing = new Error("Pool de rejeu fermé.");
    for (const job of this.queue.splice(0)) job.reject(closing);
    await Promise.all([...this.slots].map((s) => this.retire(s, closing)));
  }

  /** Worker libre, ou neuf s'il reste de la place ; `null` si tous sont occupés. */
  private freeSlot(): Slot | null {
    for (const s of this.slots) if (!s.job) return s;
    return this.slots.size < this.options.maxWorkers ? this.spawn() : null;
  }

  private spawn(): Slot {
    const worker = this.options.spawn({ resourceLimits: { ...this.options.resourceLimits } });
    // Un worker au repos ne retient pas le processus (arrêt du serveur, fin des tests).
    worker.unref();
    const slot: Slot = { worker, ready: false, job: null, jobId: 0, timer: null, startup: null, dead: false };
    slot.startup = setTimeout(() => this.fail(slot, new Error("Worker de rejeu : démarrage trop long.")), this.options.startupTimeoutMs);
    worker.on("message", (m: ReplayResponse) => this.onMessage(slot, m));
    worker.on("error", (e) =>
      this.fail(slot, isOutOfMemory(e) ? new ReplayAbortedError("memory") : new Error(`Worker de rejeu en erreur : ${e.message}`, { cause: e })),
    );
    worker.on("exit", (code) => this.fail(slot, new Error(`Worker de rejeu arrêté (code ${code}).`)));
    this.slots.add(slot);
    this.counts.spawned++;
    return slot;
  }

  private assign(slot: Slot, job: Job) {
    slot.job = job;
    if (slot.ready) this.dispatch(slot);
  }

  /** Envoie le rejeu au worker prêt ; le délai dur part maintenant (ni la file ni le démarrage n'y comptent). */
  private dispatch(slot: Slot) {
    const job = slot.job!;
    slot.jobId = this.nextId++;
    try {
      slot.worker.postMessage({ id: slot.jobId, input: job.input } satisfies ReplayRequest);
    } catch (e) {
      // Entrée non transmissible : refusée, le worker reste disponible.
      slot.job = null;
      job.reject(e);
      this.pump();
      return;
    }
    slot.timer = setTimeout(() => this.fail(slot, new ReplayAbortedError("timeout")), this.options.hardTimeoutMs);
  }

  private onMessage(slot: Slot, m: ReplayResponse) {
    if (slot.dead) return;
    if (m.type === "ready") {
      slot.ready = true;
      clearTimeout(slot.startup ?? undefined);
      slot.startup = null;
      if (slot.job) this.dispatch(slot);
      return;
    }
    const job = slot.job;
    if (!job || m.id !== slot.jobId) return;
    clearTimeout(slot.timer ?? undefined);
    slot.timer = null;
    slot.job = null;
    this.counts.completed++;
    if (m.ok) job.resolve(m.result);
    else if (m.kind === "budget") job.reject(new ReplayBudgetError());
    else {
      // Erreur du moteur : sa pile d'origine (dans le worker) pour le journal du serveur.
      const error = new Error(m.message);
      if (m.stack) error.stack = m.stack;
      job.reject(error);
    }
    if (!this.options.reuseWorkers) void this.retire(slot, null);
    this.pump();
  }

  /** Worker mort ou arrêté par une limite : retiré, son rejeu rejeté ; un worker neuf servira la suite. */
  private fail(slot: Slot, error: Error) {
    if (slot.dead) return;
    this.counts.failed++;
    void this.retire(slot, error);
    this.pump();
  }

  private retire(slot: Slot, error: Error | null): Promise<unknown> {
    if (slot.dead) return Promise.resolve();
    slot.dead = true;
    this.slots.delete(slot);
    clearTimeout(slot.timer ?? undefined);
    clearTimeout(slot.startup ?? undefined);
    const job = slot.job;
    slot.job = null;
    if (job) job.reject(error ?? new Error("Worker de rejeu retiré."));
    return slot.worker.terminate();
  }

  /** Confie les rejeux en attente aux workers libres (ou neufs). */
  private pump() {
    while (this.queue.length > 0 && !this.closed) {
      const slot = this.freeSlot();
      if (!slot) return;
      this.assign(slot, this.queue.shift()!);
    }
  }
}

let pool: ReplayPool | null = null;

/** Pool du serveur (créé au premier rejeu ; ses workers démarrent à la demande). */
export function getReplayPool(): ReplayPool {
  pool ??= new ReplayPool();
  return pool;
}

/** Rejeu d'une sauvegarde dans un worker du pool du serveur : seul rejeu utilisé en production. */
export const replayInWorker: Replayer = (input) => getReplayPool().run(input);
