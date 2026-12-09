/**
 * `fetch` des scripts JS, relié au réseau simulé de la mission (jamais au vrai réseau : le `fetch`
 * natif est retiré de l'objet global du worker). Chaque requête HTTP (redirections comprises) est un
 * appel `net` transmis au principal, qui l'exécute sur le moteur.
 *
 * N'importe que des types : chargé dans le worker JS.
 */
import type { NetCall, NetResult } from "./protocol";

/** Message du réseau absent (Atelier), commun aux modules Python et au `fetch` JS. */
export const OFFLINE_MESSAGE =
  "CyberLab : le réseau simulé n'existe que pendant une mission (pas de réseau dans l'Atelier).";

/** Navigateur de la machine d'attaque (Kali : Firefox ESR). */
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0";
const MAX_REDIRECTS = 20;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** En-têtes que le navigateur fixe lui-même (un script ne peut pas les remplacer). */
const FORBIDDEN = new Set(["host", "content-length", "connection"]);

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  303: "See Other",
  307: "Temporary Redirect",
  308: "Permanent Redirect",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  500: "Internal Server Error",
};

/** En-têtes d'une réponse (noms en minuscules, comme dans un navigateur). */
export class SimulatedHeaders {
  private readonly map = new Map<string, string>();

  constructor(init: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(init)) this.map.set(k.toLowerCase(), v);
  }

  get(name: string): string | null {
    return this.map.get(String(name).toLowerCase()) ?? null;
  }

  has(name: string): boolean {
    return this.map.has(String(name).toLowerCase());
  }

  forEach(fn: (value: string, name: string, headers: SimulatedHeaders) => void): void {
    for (const [k, v] of this.entries()) fn(v, k, this);
  }

  entries(): IterableIterator<[string, string]> {
    return [...this.map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))[Symbol.iterator]();
  }

  keys(): IterableIterator<string> {
    return [...this.entries()].map(([k]) => k)[Symbol.iterator]();
  }

  values(): IterableIterator<string> {
    return [...this.entries()].map(([, v]) => v)[Symbol.iterator]();
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
}

/** Réponse minimale : `status`, `ok`, `statusText`, `url`, `redirected`, `headers`, `text()`, `json()`. */
export class SimulatedResponse {
  readonly status: number;
  readonly statusText: string;
  readonly ok: boolean;
  readonly url: string;
  readonly redirected: boolean;
  readonly headers: SimulatedHeaders;
  private readonly body: string;
  private used = false;

  constructor(opts: { status: number; headers: Record<string, string>; body: string; url: string; redirected: boolean }) {
    this.status = opts.status;
    this.statusText = STATUS_TEXT[opts.status] ?? "";
    this.ok = opts.status >= 200 && opts.status < 300;
    this.url = opts.url;
    this.redirected = opts.redirected;
    this.headers = new SimulatedHeaders(opts.headers);
    this.body = opts.body;
  }

  get bodyUsed(): boolean {
    return this.used;
  }

  async text(): Promise<string> {
    if (this.used) throw new TypeError("Body has already been consumed.");
    this.used = true;
    return this.body;
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }
}

type FetchInit = { method?: unknown; headers?: unknown; body?: unknown; redirect?: unknown };

function headerEntries(init: unknown): [string, string][] {
  if (init === undefined || init === null) return [];
  if (Array.isArray(init)) return init.map((pair) => [String(pair[0]), String(pair[1])]);
  const h = init as { forEach?: unknown };
  if (typeof h.forEach === "function") {
    const out: [string, string][] = [];
    (h.forEach as (fn: (v: unknown, k: unknown) => void) => void).call(init, (v, k) => out.push([String(k), String(v)]));
    return out;
  }
  return Object.entries(init as Record<string, unknown>).map(([k, v]) => [k, String(v)]);
}

function bodyOf(body: unknown): { text: string; type?: string } {
  if (body === undefined || body === null) return { text: "" };
  if (typeof body === "string") return { text: body, type: "text/plain;charset=UTF-8" };
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    return { text: body.toString(), type: "application/x-www-form-urlencoded;charset=UTF-8" };
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return { text: new TextDecoder().decode(body) };
  throw new TypeError("CyberLab : corps de requête non simulé (utilise une chaîne, URLSearchParams ou des octets).");
}

function failure(result: Extract<NetResult, { ok: false }>, url: URL): TypeError {
  const port = url.port || "80";
  const cause =
    result.error === "refused"
      ? `connect ECONNREFUSED ${url.hostname}:${port}`
      : result.error === "unreachable"
        ? `connect EHOSTUNREACH ${url.hostname}:${port}`
        : result.error === "unresolved"
          ? `getaddrinfo ENOTFOUND ${url.hostname}`
          : result.message;
  return new TypeError(`fetch failed: ${cause}`);
}

function findHeader(h: Record<string, string> | undefined, name: string): string | undefined {
  if (!h) return undefined;
  const k = Object.keys(h).find((x) => x.toLowerCase() === name);
  return k === undefined ? undefined : h[k];
}

/**
 * `fetch(url, init)` simulé. `request` transmet un appel au principal ; `null` hors mission (Atelier) :
 * chaque appel échoue alors avec `OFFLINE_MESSAGE`.
 */
export function createSimulatedFetch(request: ((call: NetCall) => Promise<NetResult>) | null) {
  return async function fetch(input: unknown, init: FetchInit = {}): Promise<SimulatedResponse> {
    if (request === null) throw new TypeError(`fetch failed: ${OFFLINE_MESSAGE}`);
    let url: URL;
    try {
      url = new URL(String(input));
    } catch {
      throw new TypeError(`Failed to parse URL from ${String(input)}`);
    }
    let method = String(init.method ?? "GET").toUpperCase();
    const redirect = init.redirect === undefined ? "follow" : String(init.redirect);
    let { text: body, type } = bodyOf(init.body);
    if ((method === "GET" || method === "HEAD") && init.body !== undefined && init.body !== null) {
      throw new TypeError("Request with GET/HEAD method cannot have body.");
    }
    let extra = headerEntries(init.headers).filter(([k]) => !FORBIDDEN.has(k.toLowerCase()));

    for (let hop = 0; ; hop++) {
      if (url.protocol === "https:") throw new TypeError("fetch failed: CyberLab : HTTPS non simulé dans cette mission");
      if (url.protocol !== "http:") throw new TypeError(`fetch failed: unknown scheme ${url.protocol.slice(0, -1)}`);
      const headers: Record<string, string> = { Host: url.host, "User-Agent": USER_AGENT, Accept: "*/*" };
      if (body !== "") headers["Content-Length"] = String(new TextEncoder().encode(body).length);
      if (type && !extra.some(([k]) => k.toLowerCase() === "content-type")) headers["Content-Type"] = type;
      for (const [k, v] of extra) {
        for (const existing of Object.keys(headers)) if (existing.toLowerCase() === k.toLowerCase()) delete headers[existing];
        headers[k] = v;
      }
      const call: NetCall = {
        kind: "http",
        host: url.hostname,
        port: url.port === "" ? 80 : Number(url.port),
        method,
        path: url.pathname + url.search,
        headers,
        body,
      };
      const result = await request(call);
      if (!result.ok) throw failure(result, url);
      // Le service ne parle pas HTTP (SSH...) : le navigateur n'obtient pas de réponse.
      if (result.status === undefined) throw new TypeError("fetch failed: other side closed");
      const location = findHeader(result.headers, "location");
      if (redirect !== "manual" && REDIRECTS.has(result.status) && location !== undefined) {
        if (redirect === "error") throw new TypeError("fetch failed: unexpected redirect");
        if (hop >= MAX_REDIRECTS) throw new TypeError("fetch failed: redirect count exceeded");
        url = new URL(location, url);
        if (result.status === 303 || ((result.status === 301 || result.status === 302) && method === "POST")) {
          if (method !== "HEAD") method = "GET";
          body = "";
          type = undefined;
          extra = extra.filter(([k]) => !k.toLowerCase().startsWith("content-"));
        }
        continue;
      }
      return new SimulatedResponse({
        status: result.status,
        headers: result.headers ?? {},
        body: result.body ?? "",
        url: url.href,
        redirected: hop > 0,
      });
    }
  };
}
