import type { EventLog } from "../events/eventLog";
import { ftpBanner } from "../services/ftp";
import { parseQuery, reasonPhrase } from "../services/http";
import { isIpv4, resolveHost } from "../world/network";
import { listeningServices } from "../world/processes";
import type { Host, HttpResponse, Service, World } from "../world/types";
import type { NetCall, NetResult } from "./types";

/**
 * Réseau simulé vu par les scripts du joueur (et par `curl`) : connexion à un hôte du monde,
 * requête HTTP passée au service, bannière TCP. Pur et déterministe : les événements ne dépendent
 * que du monde et de l'appel (l'horloge n'alimente que l'en-tête `Date` des réponses).
 */

export type Connection =
  | { ok: true; host: Host; service: Service }
  | { ok: false; error: "unresolved" | "unreachable" | "refused" };

/**
 * Connexion TCP depuis `from` (bouclage : `localhost`, `127.0.0.1` désignent `from`) : nom inconnu →
 * `unresolved` ; IP sans hôte ou hôte éteint → `unreachable` ; port fermé (ou service arrêté) → `refused`.
 */
export function connect(world: World, host: string, port: number, from?: Host): Connection {
  const target = resolveHost(world, host, from);
  if (!target) return { ok: false, error: isIpv4(host) ? "unreachable" : "unresolved" };
  if (!target.up) return { ok: false, error: "unreachable" };
  // Un service arrêté (`systemctl stop`, processus tué) ne répond plus : port fermé.
  const service = listeningServices(target).find((s) => s.port === port);
  if (!service) return { ok: false, error: "refused" };
  return { ok: true, host: target, service };
}

/** Requête HTTP envoyée par un client : chemin sans sa chaîne de requête, déjà analysée dans `query`. */
export type OutgoingHttp = {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
};

/** Sépare `/a?b=1` en chemin et paramètres. */
function splitTarget(target: string): { path: string; query: Record<string, string> } {
  const q = target.indexOf("?");
  return q === -1 ? { path: target, query: {} } : { path: target.slice(0, q), query: parseQuery(target.slice(q + 1)) };
}

function findHeader(h: Record<string, string>, name: string): string | undefined {
  const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : h[k];
}

/**
 * Passe une requête au service HTTP d'un hôte connecté et émet `http_request` après le traitement
 * (le service peut émettre les siens, `login_success` par exemple). Chemin commun à `curl` et aux scripts.
 */
export function sendHttp(
  world: World,
  events: EventLog,
  host: Host,
  service: Service,
  req: OutgoingHttp,
): HttpResponse {
  if (!service.handleHttp) throw new Error(`Le service ${service.name} ne parle pas HTTP.`);
  const { method, path } = req;
  const headers = { ...req.headers };
  if (findHeader(headers, "Host") === undefined) {
    headers.Host = service.port === 80 ? host.ip : `${host.ip}:${service.port}`;
  }
  const isForm = /^application\/x-www-form-urlencoded/i.test(findHeader(headers, "Content-Type") ?? "");
  const res = service.handleHttp(
    {
      method,
      path,
      query: req.query,
      headers,
      body: req.body,
      form: isForm ? parseQuery(req.body) : {},
    },
    { host, world, emit: (e) => events.emit(e) },
  );
  events.emit({ type: "http_request", host: host.ip, port: service.port, method, path, status: res.status });
  return res;
}

/** Ligne de statut et en-têtes d'une réponse, tels qu'ils passent sur le réseau. */
export function formatResponseHead(res: HttpResponse): string {
  let s = `HTTP/1.1 ${res.status} ${res.reason ?? reasonPhrase(res.status)}\r\n`;
  for (const [k, v] of Object.entries(res.headers)) s += `${k}: ${v}\r\n`;
  return s + "\r\n";
}

/** Ce qu'envoie un service à la connexion (SSH : `SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.10`, FTP : `220 (vsFTPd 3.0.5)`), sinon rien. */
export function serviceBanner(service: Service): string | undefined {
  if (service.name === "ftp") return `${ftpBanner(service)}\r\n`;
  if (service.name !== "ssh") return undefined;
  const openssh = /^OpenSSH (\S+)(?: (\S+) (\S+))?/.exec(service.version);
  if (!openssh) return `SSH-2.0-${service.version.split(" ")[0]}\r\n`;
  const [, version, distro, revision] = openssh;
  const comment = distro !== undefined && !revision.startsWith("(") ? ` ${distro}-${revision}` : "";
  return `SSH-2.0-OpenSSH_${version}${comment}\r\n`;
}

/** Requête HTTP/1.x brute (envoyée sur une socket), ou `null` si ce n'en est pas une. */
function parseRawHttp(raw: string): OutgoingHttp | null {
  const end = /\r?\n\r?\n/.exec(raw);
  if (!end) return null;
  const lines = raw.slice(0, end.index).split(/\r?\n/);
  const start = /^([A-Za-z]{1,16}) (\/\S*) HTTP\/1\.[01]$/.exec(lines[0]);
  if (!start) return null;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const c = line.indexOf(":");
    if (c > 0) headers[line.slice(0, c).trim()] = line.slice(c + 1).trim();
  }
  return { method: start[1], ...splitTarget(start[2]), headers, body: raw.slice(end.index + end[0].length) };
}

const MESSAGES = {
  unresolved: "Name or service not known",
  unreachable: "No route to host",
  refused: "Connection refused",
} as const;

const failure = (error: keyof typeof MESSAGES): NetResult => ({ ok: false, error, message: MESSAGES[error] });

/** Exécute un appel réseau d'un script sur le monde simulé. */
export function performNetCall(world: World, events: EventLog, call: NetCall): NetResult {
  if (call.kind === "dns") {
    const target = resolveHost(world, call.host);
    if (target) return { ok: true, address: target.ip };
    return isIpv4(call.host) ? { ok: true, address: call.host } : failure("unresolved");
  }

  const conn = connect(world, call.host, call.port);
  if (!conn.ok) return failure(conn.error);
  const banner = serviceBanner(conn.service);
  const http = conn.service.handleHttp !== undefined;

  if (call.kind === "http") {
    // Le service ne parle pas HTTP : le client ne reçoit que sa bannière (requests : « Connection aborted »).
    if (!http) return banner === undefined ? { ok: true } : { ok: true, banner };
    const res = sendHttp(world, events, conn.host, conn.service, {
      method: call.method,
      ...splitTarget(call.path),
      headers: call.headers,
      body: call.body,
    });
    return { ok: true, status: res.status, headers: { ...res.headers }, body: res.body };
  }

  if (call.send === undefined) {
    events.emit({ type: "port_discovered", host: conn.host.ip, port: conn.service.port });
    return banner === undefined ? { ok: true } : { ok: true, banner };
  }
  // Données envoyées sur une connexion ouverte : seule une requête HTTP complète obtient une réponse.
  const req = http ? parseRawHttp(call.send) : null;
  if (!http || !req) return { ok: true };
  const res = sendHttp(world, events, conn.host, conn.service, req);
  return { ok: true, body: formatResponseHead(res) + res.body };
}
