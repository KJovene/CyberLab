import type { HttpRequest, HttpResponse, Service, ServiceContext } from "../world/types";
import { VfsError } from "../world/vfs";

export type HttpRoute = {
  method: string;
  path: string;
  handle: (req: HttpRequest, ctx: ServiceContext) => HttpResponse;
};

export interface HttpServiceOptions {
  port?: number;
  /** Version telle qu'affichée par nmap -sV (ex. « nginx 1.18.0 »). */
  version: string;
  /** Valeur de l'en-tête `Server` ; par défaut dérivée de `version` (« nginx 1.18.0 » → « nginx/1.18.0 »). */
  serverHeader?: string;
  webRoot?: string;
  routes?: HttpRoute[];
}

export interface ParsedUrl {
  host: string;
  port: number;
  path: string;
  query: Record<string, string>;
}

export const REASONS: Record<number, string> = {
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

export function reasonPhrase(status: number): string {
  return REASONS[status] ?? "Unknown";
}

function decodeComponent(s: string): string {
  const spaced = s.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** Analyse `a=1&b=x%20y` (format query string et corps `application/x-www-form-urlencoded`). */
export function parseQuery(qs: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of qs.split("&")) {
    if (pair === "") continue;
    const eq = pair.indexOf("=");
    const key = decodeComponent(eq === -1 ? pair : pair.slice(0, eq));
    out[key] = eq === -1 ? "" : decodeComponent(pair.slice(eq + 1));
  }
  return out;
}

const URL_RE = /^(?:([a-zA-Z][a-zA-Z0-9+.-]*):\/\/)?([^/:?#]+)(?::(\d+))?(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/;

/** Schéma d'une URL (`http`, `https`, `ftp`...), ou `null` si elle n'en a pas. */
export function urlScheme(raw: string): string | null {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(raw);
  return m ? m[1].toLowerCase() : null;
}

/** `https://` et les autres schémas renvoient `null` : seul HTTP est simulé. */
export function parseUrl(raw: string): ParsedUrl | null {
  const m = URL_RE.exec(raw);
  if (!m) return null;
  const scheme = (m[1] ?? "http").toLowerCase();
  if (scheme !== "http") return null;
  const port = m[3] === undefined ? 80 : Number(m[3]);
  if (port < 1 || port > 65535) return null;
  return { host: m[2], port, path: m[4] ?? "/", query: parseQuery(m[5] ?? "") };
}

function header(h: Record<string, string>, name: string): string | undefined {
  const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : h[k];
}

function contentTypeFor(path: string): string {
  if (/\.html?$/i.test(path)) return "text/html; charset=UTF-8";
  if (/\.txt$/i.test(path)) return "text/plain";
  return "application/octet-stream";
}

export function notFoundPage(serverHeader: string, host: string, port: number): string {
  return [
    '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">',
    "<html><head>",
    "<title>404 Not Found</title>",
    "</head><body>",
    "<h1>Not Found</h1>",
    "<p>The requested URL was not found on this server.</p>",
    "<hr>",
    `<address>${serverHeader} Server at ${host} Port ${port}</address>`,
    "</body></html>",
    "",
  ].join("\n");
}

export function createHttpService(opts: HttpServiceOptions): Service {
  const port = opts.port ?? 80;
  const webRoot = (opts.webRoot ?? "/var/www/html").replace(/\/+$/, "");
  const routes = opts.routes ?? [];
  const serverHeader = opts.serverHeader ?? opts.version.replace(" ", "/");

  function respond(req: HttpRequest, ctx: ServiceContext): HttpResponse {
    const isHead = req.method === "HEAD";
    const lookupMethod = isHead ? "GET" : req.method;
    const route = routes.find((r) => r.method === req.method && r.path === req.path)
      ?? (isHead ? routes.find((r) => r.method === lookupMethod && r.path === req.path) : undefined);
    if (route) return route.handle(req, ctx);

    const hostHeader = header(req.headers, "Host") ?? ctx.host.ip;
    const hostName = hostHeader.replace(/:\d+$/, "");
    if (req.method !== "GET" && !isHead) {
      return { status: 404, headers: { "Content-Type": "text/html; charset=UTF-8" }, body: notFoundPage(serverHeader, hostName, port) };
    }
    const segments = req.path.split("/").filter(Boolean);
    if (!segments.includes("..")) {
      let abs = webRoot + "/" + segments.join("/");
      const vfs = ctx.host.vfs;
      if (vfs.stat(abs) === "dir") {
        if (!req.path.endsWith("/")) {
          return {
            status: 301,
            headers: { Location: `http://${hostHeader}${req.path}/`, "Content-Type": "text/html; charset=UTF-8" },
            body: "",
          };
        }
        abs = abs.replace(/\/+$/, "") + "/index.html";
      }
      if (vfs.stat(abs) === "file") {
        try {
          return { status: 200, headers: { "Content-Type": contentTypeFor(abs) }, body: vfs.read(abs) };
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
        }
      }
    }
    return { status: 404, headers: { "Content-Type": "text/html; charset=UTF-8" }, body: notFoundPage(serverHeader, hostName, port) };
  }

  return {
    port,
    protocol: "tcp",
    name: "http",
    version: opts.version,
    handleHttp(req, ctx) {
      const res = respond(req, ctx);
      const rest: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (!["date", "server", "content-length", "content-type"].includes(k.toLowerCase())) rest[k] = v;
      }
      const headers: Record<string, string> = {
        Date: ctx.world.clock().toUTCString(),
        Server: serverHeader,
        "Content-Length": String(new TextEncoder().encode(res.body).length),
        "Content-Type": header(res.headers, "Content-Type") ?? "text/html; charset=UTF-8",
        ...rest,
      };
      return { status: res.status, headers, body: req.method === "HEAD" ? "" : res.body };
    },
  };
}
