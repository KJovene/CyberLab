/**
 * Messages échangés entre le thread principal et les workers d'exécution (Python, JS).
 * Partagé par les deux côtés : ce module ne contient que des types et des constantes,
 * jamais de code du moteur ni du serveur.
 */

export type Lang = "python" | "js";

export type NetCall =
  | { kind: "http"; host: string; port: number; method: string; path: string; headers: Record<string, string>; body: string }
  | { kind: "tcp"; host: string; port: number; send?: string };

export type NetResult =
  | { ok: true; status?: number; headers?: Record<string, string>; body?: string; banner?: string }
  | { ok: false; error: "refused" | "unreachable" | "unresolved" | "limit"; message: string };

/** Principal → worker. `init` transmet les tampons partagés (canal synchrone, interruption). */
export type MainToWorker =
  | { type: "init"; sync: SharedArrayBuffer; interrupt: SharedArrayBuffer }
  | { type: "run"; lang: Lang; code: string; file: string; network: boolean };

/**
 * Worker → principal. `input-request` et `net` sont des requêtes du canal synchrone :
 * le worker attend la réponse (`Atomics.wait`) ; `seq` identifie la requête.
 * `done.error` : échec du lanceur lui-même (chargement…), pas une exception du script.
 */
export type WorkerToMain =
  | { type: "ready" }
  | { type: "stdout" | "stderr"; text: string }
  | { type: "input-request"; prompt: string; seq: number }
  | { type: "net"; call: NetCall; seq: number }
  | { type: "done"; exitCode: number; error?: string };

/** Intervalle minimal entre deux envois de sortie : 2 flux × 30 envois/s ≤ 60 messages/s. */
export const OUTPUT_FLUSH_INTERVAL_MS = 1000 / 30;

/** Signal écrit dans le tampon d'interruption pour lever `KeyboardInterrupt`. */
export const SIGINT = 2;

/** Code de sortie d'un script arrêté (convention POSIX 128 + SIGINT). */
export const EXIT_INTERRUPTED = 130;
