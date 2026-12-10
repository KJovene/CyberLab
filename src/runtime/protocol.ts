/**
 * Messages échangés entre le thread principal et les workers d'exécution (Python, JS).
 * Partagé par les deux côtés : types, constantes et validation des messages. Du moteur, seul le module
 * sans dépendance des appels réseau (`engine/net/types`) ; rien du serveur.
 */
import { isNetCall, type NetCall, type NetResult } from "../engine/net/types";

export type { NetCall, NetResult };

export type Lang = "python" | "js";

/**
 * Principal → worker. `init` transmet les tampons partagés (canal synchrone, interruption).
 * `net-result` : réponse à une requête `net` du worker JS (asynchrone, sans canal synchrone).
 */
export type MainToWorker =
  | { type: "init"; sync: SharedArrayBuffer; interrupt: SharedArrayBuffer }
  | { type: "run"; runId: number; lang: Lang; code: string; file: string; network: boolean }
  | { type: "net-result"; runId: number; seq: number; result: NetResult };

/**
 * Worker → principal. `runId` : exécution d'origine (le principal ignore les messages d'une autre).
 * `input-request` (Python) est une requête du canal synchrone : le worker attend la réponse
 * (`Atomics.wait`) ; `seq` identifie la requête. `net` (worker JS, `fetch`) : le principal répond par un
 * message `net-result` portant le même `seq` ; Python n'a pas de réseau (une requête `net` venue du
 * canal synchrone reçoit une erreur).
 * `done.error` : échec du lanceur lui-même (chargement, `runId` 0), pas une exception du script.
 */
export type WorkerToMain =
  | { type: "ready" }
  | { type: "stdout" | "stderr"; runId: number; text: string }
  | { type: "input-request"; runId: number; prompt: string; seq: number }
  | { type: "net"; runId: number; call: NetCall; seq: number }
  | { type: "done"; runId: number; exitCode: number; error?: string };

/** Intervalle minimal entre deux envois de sortie : 2 flux × 30 envois/s ≤ 60 messages/s. */
export const OUTPUT_FLUSH_INTERVAL_MS = 1000 / 30;

/** Signal écrit dans le tampon d'interruption pour lever `KeyboardInterrupt`. */
export const SIGINT = 2;

/** Code de sortie d'un script arrêté (convention POSIX 128 + SIGINT). */
export const EXIT_INTERRUPTED = 130;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null;
const isInt = (v: unknown): v is number => Number.isInteger(v);

/**
 * Vrai si `data` est un message worker → principal bien formé. Le principal ignore tout le reste :
 * le worker exécute du code du joueur, ses messages ne sont pas dignes de confiance.
 */
export function isWorkerMessage(data: unknown): data is WorkerToMain {
  if (!isObj(data)) return false;
  if (data.type === "ready") return true;
  if (!isInt(data.runId)) return false;
  switch (data.type) {
    case "stdout":
    case "stderr":
      return typeof data.text === "string";
    case "input-request":
      return typeof data.prompt === "string" && isInt(data.seq);
    case "net":
      return isInt(data.seq) && isNetCall(data.call);
    case "done":
      return isInt(data.exitCode) && (data.error === undefined || typeof data.error === "string");
    default:
      return false;
  }
}
