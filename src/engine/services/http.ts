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

type Family = "apache" | "nginx";

function familyOf(serverHeader: string): Family {
  return /^nginx/i.test(serverHeader) ? "nginx" : "apache";
}

/** Valeur de `Server` à partir de la version façon nmap : « Apache httpd 2.4.52 ((Ubuntu)) » → « Apache/2.4.52 (Ubuntu) ». */
export function deriveServerHeader(version: string): string {
  const apache = /^Apache httpd (\S+)(?: \((.+)\))?$/.exec(version);
  if (apache) {
    const extra = apache[2] === undefined ? "" : ` ${apache[2].startsWith("(") ? apache[2] : `(${apache[2]})`}`;
    return `Apache/${apache[1]}${extra}`;
  }
  const nginx = /^nginx (\S+)(.*)$/.exec(version);
  if (nginx) return `nginx/${nginx[1]}${nginx[2]}`;
  return version.replace(" ", "/");
}

/** Pages d'erreur 404/405, une par famille de serveur (choisie d'après l'en-tête `Server`). */
export function errorPage(
  status: 404 | 405,
  e: { serverHeader: string; host: string; port: number; path: string; method: string },
): string {
  if (familyOf(e.serverHeader) === "nginx") {
    const title = status === 404 ? "404 Not Found" : "405 Not Allowed";
    return `<html>\r\n<head><title>${title}</title></head>\r\n<body>\r\n<center><h1>${title}</h1></center>\r\n<hr><center>${e.serverHeader}</center>\r\n</body>\r\n</html>\r\n`;
  }
  const [title, h1, msg] =
    status === 404
      ? ["404 Not Found", "Not Found", `The requested URL ${e.path} was not found on this server.`]
      : ["405 Method Not Allowed", "Method Not Allowed", `The requested method ${e.method} is not allowed for this URL.`];
  return [
    '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">',
    "<html><head>",
    `<title>${title}</title>`,
    "</head><body>",
    `<h1>${h1}</h1>`,
    `<p>${msg}</p>`,
    "<hr>",
    `<address>${e.serverHeader} Server at ${e.host} Port ${e.port}</address>`,
    "</body></html>",
    "",
  ].join("\n");
}

export function createHttpService(opts: HttpServiceOptions): Service {
  const port = opts.port ?? 80;
  const webRoot = (opts.webRoot ?? "/var/www/html").replace(/\/+$/, "");
  const routes = opts.routes ?? [];
  const serverHeader = opts.serverHeader ?? deriveServerHeader(opts.version);

  function respond(req: HttpRequest, ctx: ServiceContext): HttpResponse {
    const isHead = req.method === "HEAD";
    const lookupMethod = isHead ? "GET" : req.method;
    const route = routes.find((r) => r.method === req.method && r.path === req.path)
      ?? (isHead ? routes.find((r) => r.method === lookupMethod && r.path === req.path) : undefined);
    if (route) return route.handle(req, ctx);

    const hostHeader = header(req.headers, "Host") ?? ctx.host.ip;
    const hostName = hostHeader.replace(/:\d+$/, "");
    const nginx = familyOf(serverHeader) === "nginx";
    const err = (status: 404 | 405): HttpResponse => ({
      status,
      ...(status === 405 && nginx ? { reason: "Not Allowed" } : {}),
      headers: {
        "Content-Type": "text/html; charset=UTF-8",
        ...(status === 405 && familyOf(serverHeader) === "apache" ? { Allow: "GET,POST,OPTIONS,HEAD" } : {}),
      },
      body: errorPage(status, { serverHeader, host: hostName, port, path: req.path, method: req.method }),
    });
    const readOnly = req.method === "GET" || isHead;
    const segments = req.path.split("/").filter(Boolean);
    if (!segments.includes("..")) {
      let abs = webRoot + "/" + segments.join("/");
      const vfs = ctx.host.vfs;
      if (vfs.stat(abs) === "dir") {
        if (!req.path.endsWith("/")) {
          if (!readOnly && nginx) return err(405);
          return {
            status: 301,
            headers: { Location: `http://${hostHeader}${req.path}/`, "Content-Type": "text/html; charset=UTF-8" },
            body: "",
          };
        }
        abs = abs.replace(/\/+$/, "") + "/index.html";
      }
      if (vfs.stat(abs) === "file") {
        // Apache sert les fichiers statiques quelle que soit la méthode ; nginx répond 405.
        if (!readOnly && nginx) return err(405);
        try {
          return { status: 200, headers: { "Content-Type": contentTypeFor(abs) }, body: vfs.read(abs) };
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
        }
      }
    }
    return err(404);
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
      return { status: res.status, ...(res.reason ? { reason: res.reason } : {}), headers, body: req.method === "HEAD" ? "" : res.body };
    },
  };
}
