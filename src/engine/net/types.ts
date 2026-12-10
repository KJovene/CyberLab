/**
 * Appels réseau des scripts du joueur vers le réseau simulé (aujourd'hui `fetch` des scripts JS : `http` ;
 * `tcp` et `dns` restent pris en charge, équivalents de nmap -p et de la résolution de noms), tels qu'ils
 * sont transmis par les workers puis enregistrés dans l'action `script` d'une partie.
 *
 * Ce module n'importe rien : il est partagé par le moteur, le protocole des workers (`src/runtime/`)
 * et la validation serveur, sans entraîner le reste du moteur dans le code des workers.
 */

export type NetCall =
  | { kind: "http"; host: string; port: number; method: string; path: string; headers: Record<string, string>; body: string }
  | { kind: "tcp"; host: string; port: number; send?: string }
  | { kind: "dns"; host: string };

/**
 * Réponse du réseau simulé. HTTP : `status`, `headers`, `body` (sans `status` si le service n'est pas
 * HTTP : `banner` seulement). TCP : `banner` à la connexion ; `body` = réponse HTTP brute à un `send`.
 * DNS : `address`.
 */
export type NetResult =
  | { ok: true; status?: number; headers?: Record<string, string>; body?: string; banner?: string; address?: string }
  | { ok: false; error: "refused" | "unreachable" | "unresolved" | "limit"; message: string };

/** Appels réseau d'un script au maximum (au-delà : `limit`). */
export const MAX_SCRIPT_CALLS = 500;
/** Appels réseau enregistrés au maximum dans une partie (tous scripts confondus). */
export const MAX_RUN_SCRIPT_CALLS = 5000;
/** Taille maximale d'un appel enregistré (longueur de son JSON). */
export const MAX_NET_CALL_CHARS = 8192;

export const SCRIPT_CALL_LIMIT_MESSAGE = `CyberLab : limite de ${MAX_SCRIPT_CALLS} requêtes par script`;
export const RUN_CALL_LIMIT_MESSAGE = `CyberLab : limite de ${MAX_RUN_SCRIPT_CALLS} requêtes par partie (recommence la mission pour repartir de zéro)`;
export const INVALID_CALL_MESSAGE = "CyberLab : requête invalide ou trop volumineuse";

const HTTP_METHOD = /^[A-Za-z]{1,16}$/;
const MAX_HOST_LENGTH = 253;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPort = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 65535;
const isHost = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= MAX_HOST_LENGTH;
const hasOnlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

/** Forme d'un appel (sans contrôle de taille) : ce que le principal accepte d'un worker. */
export function isNetCall(v: unknown): v is NetCall {
  if (!isObj(v) || typeof v.host !== "string") return false;
  switch (v.kind) {
    case "http":
      return (
        Number.isInteger(v.port) &&
        typeof v.method === "string" &&
        typeof v.path === "string" &&
        isObj(v.headers) &&
        Object.values(v.headers).every((x) => typeof x === "string") &&
        typeof v.body === "string"
      );
    case "tcp":
      return Number.isInteger(v.port) && (v.send === undefined || typeof v.send === "string");
    case "dns":
      return true;
    default:
      return false;
  }
}

/**
 * Appel enregistrable : forme exacte (aucun champ en plus), hôte, port et méthode valides, JSON d'au plus
 * `MAX_NET_CALL_CHARS` caractères. Même règle côté moteur (avant d'enregistrer) et côté serveur.
 */
export function isValidNetCall(v: unknown): v is NetCall {
  if (!isNetCall(v) || !isHost(v.host)) return false;
  const o = v as unknown as Record<string, unknown>;
  switch (v.kind) {
    case "http":
      if (!hasOnlyKeys(o, ["kind", "host", "port", "method", "path", "headers", "body"])) return false;
      if (!isPort(v.port) || !HTTP_METHOD.test(v.method)) return false;
      break;
    case "tcp":
      if (!hasOnlyKeys(o, ["kind", "host", "port", "send"]) || !isPort(v.port)) return false;
      break;
    case "dns":
      if (!hasOnlyKeys(o, ["kind", "host"])) return false;
      break;
  }
  return JSON.stringify(v).length <= MAX_NET_CALL_CHARS;
}

/** Copie d'un appel avec ses seuls champs connus (rien de ce qu'un worker aurait ajouté). */
export function normalizeNetCall(call: NetCall): NetCall {
  switch (call.kind) {
    case "http":
      return {
        kind: "http",
        host: call.host,
        port: call.port,
        method: call.method,
        path: call.path,
        headers: { ...call.headers },
        body: call.body,
      };
    case "tcp":
      return call.send === undefined
        ? { kind: "tcp", host: call.host, port: call.port }
        : { kind: "tcp", host: call.host, port: call.port, send: call.send };
    case "dns":
      return { kind: "dns", host: call.host };
  }
}
