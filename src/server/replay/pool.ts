import "server-only";
import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { ReplayRequest } from "./protocol";
import type { Replayer, ReplayInput, ReplayResult } from "./replay";

/**
 * Rejeu des sauvegardes isolé dans des PROCESSUS enfants (`child_process.fork`, P7-R13 / P7-R16) : une
 * ligne de commande qui ferait exploser le coût du moteur fait échouer son processus de rejeu — la
 * sauvegarde est refusée — sans jamais faire tomber ni bloquer le serveur.
 *
 * Pourquoi pas un `worker_threads` : ses `resourceLimits` ne rattrapent que certaines allocations ; une
 * Map qui grossit, un tableau géant ou un grand `join` déclenchent un arrêt fatal de V8 qui tue TOUT le
 * processus (serveur compris). Un processus enfant meurt seul : V8 s'y arrête sur `--max-old-space-size`.
 *
 * Limites : tas V8 de 256 Mo (anciennes générations) et 16 Mo par semi-espace (jeunes générations), pile
 * d'environ 4 Mo. Ce plafond ne compte ni les tampons binaires (`ArrayBuffer`) ni le dépassement d'une
 * grosse allocation unique : un processus de rejeu a été mesuré jusqu'à ~620 Mo de mémoire résidente avant
 * son arrêt (voir docs/DEPLOIEMENT.md). La base reste dans le serveur : l'enfant ne fait que le rejeu pur.
 */

export const REPLAY_MAX_OLD_SPACE_MB = 256;
export const REPLAY_MAX_SEMI_SPACE_MB = 16;
/** Pile de V8 (Ko) : ~4 Mo, sous la pile de 8 Mo du thread principal (Linux, macOS). */
export const REPLAY_STACK_SIZE_KB = 3900;
/** Options de Node de chaque processus de rejeu. */
export const REPLAY_CHILD_FLAGS: readonly string[] = [
  `--max-old-space-size=${REPLAY_MAX_OLD_SPACE_MB}`,
  `--max-semi-space-size=${REPLAY_MAX_SEMI_SPACE_MB}`,
  `--stack-size=${REPLAY_STACK_SIZE_KB}`,
];
/** Délai dur d'un rejeu (en plus du budget coopératif de 3 s) : au-delà, `SIGKILL`. */
export const REPLAY_HARD_TIMEOUT_MS = 5000;
/** Processus de rejeu actifs au plus (un rejeu chacun). */
export const MAX_CONCURRENT_REPLAYS = 2;
/** Rejeux en attente au plus ; au-delà, refus immédiat (`ReplayBusyError`, 503). */
export const MAX_QUEUED_REPLAYS = 16;
/** Attente maximale dans la file ; au-delà, refus (`ReplayBusyError`, 503). */
export const MAX_QUEUE_WAIT_MS = 15_000;
/** Démarrage d'un processus (chargement du moteur et des missions) au plus ; au-delà, il est tué. */
export const REPLAY_STARTUP_TIMEOUT_MS = 20_000;
/** Disjoncteur : après ce nombre d'échecs de démarrage consécutifs… */
export const REPLAY_CIRCUIT_FAILURES = 3;
/** … les sauvegardes sont refusées tout de suite (503) pendant ce délai, au lieu d'un essai par sauvegarde. */
export const REPLAY_CIRCUIT_OPEN_MS = 30_000;

/** Processus de rejeu de production, compilé à côté de `server.js` (`scripts/build-replay-child.mjs`). */
export const REPLAY_CHILD_BUNDLE = "replay-child.cjs";
/** Source du processus de rejeu, chargée par `tsx` hors production (`next dev`, Vitest). */
export const REPLAY_CHILD_SOURCE = "src/server/replay/child.ts";

/** Rejeu arrêté : mémoire épuisée (arrêt fatal de V8), délai dur dépassé, ou processus mort en cours de rejeu. */
export class ReplayAbortedError extends Error {
  readonly reason: "memory" | "timeout" | "crash";
  constructor(reason: "memory" | "timeout" | "crash") {
    super(
      reason === "memory"
        ? "Rejeu arrêté : mémoire du processus de rejeu épuisée."
        : reason === "timeout"
          ? "Rejeu arrêté : délai dépassé."
          : "Rejeu arrêté : processus de rejeu mort.",
    );
    this.name = "ReplayAbortedError";
    this.reason = reason;
  }
}

/** File des rejeux pleine ou attente trop longue : la sauvegarde est refusée (503, le navigateur réessaie). */
export class ReplayBusyError extends Error {
  constructor(message = "File des rejeux pleine.") {
    super(message);
    this.name = "ReplayBusyError";
  }
}

/** Processus de rejeu impossible à démarrer (point d'entrée absent ou cassé, disjoncteur ouvert) : 503. */
export class ReplayUnavailableError extends ReplayBusyError {
  constructor(message = "Processus de rejeu indisponible.") {
    super(message);
    this.name = "ReplayUnavailableError";
  }
}

/** Lance un processus de rejeu avec les options de Node données (limites comprises). */
export type SpawnReplayChild = (limitFlags: readonly string[]) => ChildProcess;

/**
 * Point d'entrée du processus de rejeu. Production : `replay-child.cjs` dans le dossier de `server.js`
 * (`server.js` s'y place au démarrage, d'où qu'on le lance). Ailleurs : la source, par `tsx`.
 */
export function replayChildEntry(nodeEnv = process.env.NODE_ENV, cwd = process.cwd()): { file: string; execArgv: string[] } {
  return nodeEnv === "production"
    ? { file: join(cwd, REPLAY_CHILD_BUNDLE), execArgv: [] }
    : { file: join(cwd, REPLAY_CHILD_SOURCE), execArgv: ["--import", "tsx"] };
}

/** Environnement minimal : le processus de rejeu n'a besoin d'aucun secret du serveur. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV };
  for (const key of ["TMPDIR", "TMP", "TEMP"]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export const defaultSpawn: SpawnReplayChild = (limitFlags) => {
  const entry = replayChildEntry();
  if (!existsSync(entry.file)) throw new Error(`point d'entrée introuvable : ${entry.file}`);
  return fork(entry.file, [], {
    execArgv: [...entry.execArgv, ...limitFlags],
    env: childEnv(),
    // stderr hérité : un arrêt fatal de V8 (« JavaScript heap out of memory ») apparaît dans les journaux.
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    serialization: "json",
  });
};

export type ReplayPoolOptions = {
  /** Lance un processus de rejeu. Tests : processus hostile. */
  spawn?: SpawnReplayChild;
  maxProcesses?: number;
  maxQueued?: number;
  maxQueueWaitMs?: number;
  hardTimeoutMs?: number;
  startupTimeoutMs?: number;
  childFlags?: readonly string[];
  /**
   * Processus réutilisé d'une sauvegarde à l'autre (défaut, sauf sous `next dev` : un processus neuf par
   * rejeu y charge le code du moteur tel qu'il vient d'être modifié).
   */
  reuseProcesses?: boolean;
  circuitFailures?: number;
  circuitOpenMs?: number;
};

export type ReplayPoolStats = {
  /** Processus de rejeu vivants (au travail, en démarrage ou au repos). */
  processes: number;
  /** Rejeux confiés à un processus. */
  active: number;
  /** Rejeux en attente d'un processus. */
  queued: number;
  spawned: number;
  /** Rejeux terminés par une réponse du processus (résultat ou erreur du moteur). */
  completed: number;
  /** Processus morts ou tués après leur démarrage (mémoire, délai, plantage). */
  failed: number;
  /** Échecs de démarrage consécutifs (disjoncteur). */
  startupFailures: number;
};

type Job = { input: ReplayInput; resolve: (r: ReplayResult) => void; reject: (e: unknown) => void; queueTimer: ReturnType<typeof setTimeout> | null };
type Slot = {
  child: ChildProcess;
  ready: boolean;
  job: Job | null;
  jobId: number;
  timer: ReturnType<typeof setTimeout> | null;
  startup: ReturnType<typeof setTimeout> | null;
  /** Retiré du pool (mort, tué ou retiré) : ses événements suivants sont ignorés. */
  dead: boolean;
};

/** Mort d'un processus en cours de rejeu : arrêt fatal de V8 (`SIGABRT`, `SIGTRAP`) ou tué par le noyau (`SIGKILL`). */
function deathReason(code: number | null, signal: NodeJS.Signals | null): "memory" | "crash" {
  return signal === "SIGABRT" || signal === "SIGTRAP" || signal === "SIGKILL" || code === 134 || code === 133 ? "memory" : "crash";
}

/** Processus de rejeu vivants : tués quand le serveur s'arrête (ils s'arrêtent aussi d'eux-mêmes, canal IPC fermé). */
const LIVE_KEY = Symbol.for("cyberlab.replayChildren");
function liveChildren(): Set<ChildProcess> {
  const g = globalThis as { [LIVE_KEY]?: Set<ChildProcess> };
  if (!g[LIVE_KEY]) {
    const live = new Set<ChildProcess>();
    g[LIVE_KEY] = live;
    process.once("exit", () => {
      for (const c of live) c.kill("SIGKILL");
    });
  }
  return g[LIVE_KEY];
}

const isCount = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;

/** Résultat bien formé (le processus de rejeu n'est pas cru sur parole). */
function isReplayResult(x: unknown): x is ReplayResult {
  if (typeof x !== "object" || x === null) return false;
  const r = x as Record<string, unknown>;
  const fix = r.fix as Record<string, unknown> | null | undefined;
  return (
    isCount(r.done) &&
    isCount(r.total) &&
    typeof r.captured === "boolean" &&
    isCount(r.hintsUsed) &&
    Array.isArray(r.paths) &&
    r.paths.every((p) => typeof p === "string") &&
    typeof fix === "object" &&
    fix !== null &&
    typeof fix.validated === "boolean" &&
    typeof fix.revealed === "boolean" &&
    typeof fix.revealedBeforeValidation === "boolean" &&
    isCount(fix.hardening)
  );
}

const unavailable = (detail: string) => console.error(`[cyberlab] processus de rejeu indisponible : ${detail}`);

export class ReplayPool {
  readonly options: Required<ReplayPoolOptions>;
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private nextId = 1;
  private closed = false;
  private circuitOpenUntil = 0;
  private readonly counts = { spawned: 0, completed: 0, failed: 0, startupFailures: 0 };

  constructor(opts: ReplayPoolOptions = {}) {
    this.options = {
      spawn: opts.spawn ?? defaultSpawn,
      maxProcesses: opts.maxProcesses ?? MAX_CONCURRENT_REPLAYS,
      maxQueued: opts.maxQueued ?? MAX_QUEUED_REPLAYS,
      maxQueueWaitMs: opts.maxQueueWaitMs ?? MAX_QUEUE_WAIT_MS,
      hardTimeoutMs: opts.hardTimeoutMs ?? REPLAY_HARD_TIMEOUT_MS,
      startupTimeoutMs: opts.startupTimeoutMs ?? REPLAY_STARTUP_TIMEOUT_MS,
      childFlags: opts.childFlags ?? REPLAY_CHILD_FLAGS,
      reuseProcesses: opts.reuseProcesses ?? process.env.NODE_ENV !== "development",
      circuitFailures: opts.circuitFailures ?? REPLAY_CIRCUIT_FAILURES,
      circuitOpenMs: opts.circuitOpenMs ?? REPLAY_CIRCUIT_OPEN_MS,
    };
  }

  /**
   * Rejoue dans un processus de rejeu. Rejets : `ReplayBudgetError` (budget coopératif),
   * `ReplayAbortedError` (mémoire, délai dur, processus mort), `ReplayBusyError` (file pleine, attente trop
   * longue), `ReplayUnavailableError` (processus impossible à démarrer), `Error` (erreur du moteur).
   */
  run(input: ReplayInput): Promise<ReplayResult> {
    return new Promise<ReplayResult>((resolve, reject) => {
      if (this.closed) return reject(new Error("Pool de rejeu fermé."));
      if (Date.now() < this.circuitOpenUntil) return reject(new ReplayUnavailableError());
      const job: Job = { input, resolve, reject, queueTimer: null };
      if (this.tryAssign(job)) return;
      if (this.queue.length >= this.options.maxQueued) return reject(new ReplayBusyError());
      job.queueTimer = setTimeout(() => {
        const i = this.queue.indexOf(job);
        if (i < 0) return;
        this.queue.splice(i, 1);
        reject(new ReplayBusyError("Attente trop longue dans la file des rejeux."));
      }, this.options.maxQueueWaitMs);
      this.queue.push(job);
    });
  }

  stats(): ReplayPoolStats {
    let active = 0;
    for (const s of this.slots) if (s.job) active++;
    return { processes: this.slots.size, active, queued: this.queue.length, ...this.counts };
  }

  /** Tue les processus ; les rejeux en cours ou en attente sont rejetés. */
  async close(): Promise<void> {
    this.closed = true;
    this.rejectQueued(new Error("Pool de rejeu fermé."));
    const exits = [...this.slots].map((s) => {
      const exited = new Promise((r) => (s.child.exitCode !== null || s.child.signalCode !== null ? r(null) : s.child.once("exit", r)));
      this.retire(s, new Error("Pool de rejeu fermé."));
      return exited;
    });
    await Promise.all(exits);
  }

  /**
   * Confie `job` à un processus libre, ou neuf s'il reste de la place : `true` si c'est fait (ou si le
   * démarrage a échoué et `job` a été rejeté) ; `false` si tous les processus sont occupés.
   */
  private tryAssign(job: Job): boolean {
    for (const s of this.slots) {
      if (!s.job) {
        this.assign(s, job);
        return true;
      }
    }
    if (this.slots.size >= this.options.maxProcesses) return false;
    let slot: Slot;
    try {
      slot = this.spawn();
    } catch (e) {
      // Échec synchrone (point d'entrée absent…) : la sauvegarde est refusée, jamais une exception non rattrapée.
      const detail = e instanceof Error ? e.message : String(e);
      if (job.queueTimer) clearTimeout(job.queueTimer);
      unavailable(detail);
      job.reject(new ReplayUnavailableError(`Processus de rejeu indisponible : ${detail}`));
      this.startupFailed();
      return true;
    }
    this.assign(slot, job);
    return true;
  }

  private spawn(): Slot {
    const child = this.options.spawn(this.options.childFlags);
    // Un processus au repos ne retient pas le serveur (arrêt, fin des tests).
    child.unref();
    child.channel?.unref();
    const live = liveChildren();
    live.add(child);
    child.once("exit", () => live.delete(child));
    const slot: Slot = { child, ready: false, job: null, jobId: 0, timer: null, startup: null, dead: false };
    slot.startup = setTimeout(() => this.lost(slot, "démarrage trop long"), this.options.startupTimeoutMs);
    child.on("message", (m: unknown) => this.onMessage(slot, m));
    child.on("error", (e) => this.lost(slot, e.message));
    child.on("exit", (code, signal) => this.lost(slot, `arrêt (code ${code}, signal ${signal})`, code, signal));
    this.slots.add(slot);
    this.counts.spawned++;
    return slot;
  }

  private assign(slot: Slot, job: Job) {
    if (job.queueTimer) clearTimeout(job.queueTimer);
    job.queueTimer = null;
    slot.job = job;
    if (slot.ready) this.dispatch(slot);
  }

  /** Envoie le rejeu au processus prêt ; le délai dur part maintenant (ni la file ni le démarrage n'y comptent). */
  private dispatch(slot: Slot) {
    const job = slot.job!;
    const id = this.nextId++;
    slot.jobId = id;
    slot.child.send({ id, input: job.input } satisfies ReplayRequest, (error) => {
      if (error && slot.jobId === id) this.lost(slot, `envoi impossible : ${error.message}`);
    });
    slot.timer = setTimeout(() => {
      this.counts.failed++;
      this.retire(slot, new ReplayAbortedError("timeout"));
      this.pump();
    }, this.options.hardTimeoutMs);
  }

  /**
   * Message du processus de rejeu : jamais une exception dans le gestionnaire d'événement du serveur, jamais
   * un rejeu laissé sans réponse. Un message mal formé (forme, `id` inconnu, résultat invalide) est une faute
   * du processus : il est tué et son rejeu rejeté (sinon la sauvegarde de l'utilisateur resterait « en cours »).
   */
  private onMessage(slot: Slot, raw: unknown) {
    if (slot.dead) return;
    try {
      const fault = this.handleMessage(slot, raw);
      if (fault) this.violation(slot, fault);
    } catch (e) {
      this.violation(slot, `message non traité (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  /** Traite un message ; renvoie la faute s'il est mal formé. */
  private handleMessage(slot: Slot, raw: unknown): string | null {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "message illisible";
    const m = raw as Record<string, unknown>;
    if (m.type === "ready") {
      // Répété (processus fautif) : sans effet.
      if (slot.ready) return null;
      slot.ready = true;
      this.counts.startupFailures = 0;
      clearTimeout(slot.startup ?? undefined);
      slot.startup = null;
      if (slot.job) this.dispatch(slot);
      return null;
    }
    if (m.type !== "result") return "type de message inconnu";
    const job = slot.job;
    if (!job) return "résultat sans rejeu en cours";
    if (m.id !== slot.jobId) return "résultat d'un autre rejeu";
    if (typeof m.ok !== "boolean") return "résultat mal formé";
    let outcome: { result: ReplayResult } | { error: Error };
    if (m.ok) {
      if (!isReplayResult(m.result)) return "résultat mal formé";
      outcome = { result: m.result };
    } else if (m.kind === "budget") outcome = { error: new ReplayBudgetError() };
    else if (m.kind === "error" && typeof m.message === "string") {
      // Erreur du moteur : sa pile d'origine (dans le processus de rejeu) pour le journal du serveur.
      const error = new Error(m.message);
      if (typeof m.stack === "string") error.stack = m.stack;
      outcome = { error };
    } else return "erreur mal formée";
    clearTimeout(slot.timer ?? undefined);
    slot.timer = null;
    slot.job = null;
    this.counts.completed++;
    if ("result" in outcome) job.resolve(outcome.result);
    else job.reject(outcome.error);
    if (!this.options.reuseProcesses) this.retire(slot, null);
    this.pump();
    return null;
  }

  /** Processus fautif (message mal formé) : tué, son rejeu rejeté (erreur interne). */
  private violation(slot: Slot, fault: string) {
    if (slot.dead) return;
    console.error(`[cyberlab] processus de rejeu fautif : ${fault} ; processus tué.`);
    this.counts.failed++;
    this.retire(slot, new Error(`Processus de rejeu fautif : ${fault}.`));
    this.pump();
  }

  /** Processus perdu (mort, erreur, démarrage trop long) : retiré, son rejeu rejeté ; un neuf servira la suite. */
  private lost(slot: Slot, detail: string, code: number | null = null, signal: NodeJS.Signals | null = null) {
    if (slot.dead) return;
    if (!slot.ready) {
      unavailable(detail);
      this.retire(slot, new ReplayUnavailableError(`Processus de rejeu indisponible : ${detail}`));
      this.startupFailed();
    } else {
      this.counts.failed++;
      this.retire(slot, slot.job ? new ReplayAbortedError(deathReason(code, signal)) : null);
    }
    this.pump();
  }

  /** Échec de démarrage : au-delà du seuil, le disjoncteur refuse les sauvegardes un moment. */
  private startupFailed() {
    this.counts.startupFailures++;
    if (this.counts.startupFailures < this.options.circuitFailures) return;
    this.circuitOpenUntil = Date.now() + this.options.circuitOpenMs;
    unavailable(
      `${this.counts.startupFailures} échecs de démarrage consécutifs, sauvegardes refusées pendant ${Math.round(this.options.circuitOpenMs / 1000)} s.`,
    );
    this.rejectQueued(new ReplayUnavailableError());
  }

  private rejectQueued(error: Error) {
    for (const job of this.queue.splice(0)) {
      if (job.queueTimer) clearTimeout(job.queueTimer);
      job.reject(error);
    }
  }

  private retire(slot: Slot, error: Error | null) {
    if (slot.dead) return;
    slot.dead = true;
    this.slots.delete(slot);
    clearTimeout(slot.timer ?? undefined);
    clearTimeout(slot.startup ?? undefined);
    const job = slot.job;
    slot.job = null;
    if (job) job.reject(error ?? new Error("Processus de rejeu retiré."));
    if (slot.child.exitCode === null && slot.child.signalCode === null) slot.child.kill("SIGKILL");
  }

  /** Confie les rejeux en attente aux processus libres (ou neufs). */
  private pump() {
    while (this.queue.length > 0 && !this.closed) {
      if (Date.now() < this.circuitOpenUntil) return this.rejectQueued(new ReplayUnavailableError());
      const job = this.queue[0];
      if (!this.tryAssign(job)) return;
      // Confié (ou rejeté par un échec de démarrage) : il quitte la file.
      if (this.queue[0] === job) this.queue.shift();
    }
  }
}

let pool: ReplayPool | null = null;

/** Pool du serveur (créé au premier rejeu ; ses processus démarrent à la demande). */
export function getReplayPool(): ReplayPool {
  pool ??= new ReplayPool();
  return pool;
}

/**
 * Rejeu d'une sauvegarde dans un processus du pool du serveur : seul rejeu utilisé en production. (Nom de
 * l'interface du plan ; le rejeu tourne dans un processus enfant, plus dans un `worker_threads`.)
 */
export const replayInWorker: Replayer = (input) => getReplayPool().run(input);
