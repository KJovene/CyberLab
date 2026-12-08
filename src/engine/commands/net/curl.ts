import { isIpv4, resolveHost } from "../../world/network";
import { parseQuery, parseUrl, reasonPhrase, urlScheme } from "../../services/http";
import type { HttpRequest, HttpResponse } from "../../world/types";
import { unsupportedOption } from "../fs";
import type { Command, CommandResult } from "../types";

const MAX_REDIRECTS = 50;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NO_URL = "curl: try 'curl --help' or 'curl --manual' for more information";

interface Options {
  include: boolean;
  head: boolean;
  silent: boolean;
  showError: boolean;
  follow: boolean;
  method: string | null;
  data: string[];
  headers: [string, string][];
  urls: string[];
}

function parseArgs(args: string[]): Options | CommandResult {
  const o: Options = {
    include: false, head: false, silent: false, showError: false, follow: false,
    method: null, data: [], headers: [], urls: [],
  };
  const LONG: Record<string, string> = {
    "--include": "i", "--head": "I", "--silent": "s", "--show-error": "S", "--location": "L",
    "--request": "X", "--data": "d", "--header": "H",
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--") && a.length > 2) {
      const short = LONG[a];
      if (!short) return unsupportedOption("curl", a);
      args = [...args.slice(0, i), `-${short}`, ...args.slice(i + 1)];
      i--;
      continue;
    }
    if (a.startsWith("-") && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (ch === "i") o.include = true;
        else if (ch === "I") o.head = true;
        else if (ch === "s") o.silent = true;
        else if (ch === "S") o.showError = true;
        else if (ch === "L") o.follow = true;
        else if (ch === "X" || ch === "d" || ch === "H") {
          const attached = a.slice(j + 1);
          const value = attached !== "" ? attached : args[++i];
          if (value === undefined) {
            return { stdout: "", stderr: `curl: option -${ch}: requires parameter\n${NO_URL}`, exitCode: 2 };
          }
          if (ch === "X") o.method = value;
          else if (ch === "d") {
            if (value.startsWith("@")) return unsupportedOption("curl", "-d @fichier");
            o.data.push(value);
          } else {
            const c = value.indexOf(":");
            if (c > 0) o.headers.push([value.slice(0, c).trim(), value.slice(c + 1).trim()]);
          }
          break;
        } else return unsupportedOption("curl", `-${ch}`);
      }
    } else o.urls.push(a);
  }
  return o;
}

function setHeader(h: Record<string, string>, name: string, value: string): void {
  for (const k of Object.keys(h)) if (k.toLowerCase() === name.toLowerCase()) delete h[k];
  h[name] = value;
}

function formatHead(res: HttpResponse): string {
  let s = `HTTP/1.1 ${res.status} ${res.reason ?? reasonPhrase(res.status)}\r\n`;
  for (const [k, v] of Object.entries(res.headers)) s += `${k}: ${v}\r\n`;
  return s + "\r\n";
}

const curl: Command = {
  name: "curl",
  summary: "Envoie une requête HTTP et affiche la réponse.",
  manual: [
    "curl [options] <url>",
    "",
    "À quoi ça sert : parler à un site web en ligne de commande. Une requête HTTP, c'est un message envoyé",
    "à un serveur : « donne-moi cette page » (GET) ou « prends ces données » (POST). Le serveur répond par",
    "un code de statut (200 = succès, 404 = introuvable, 401 = non autorisé, 301/302 = redirection),",
    "des en-têtes (infos sur la réponse) et un corps (le contenu de la page).",
    "",
    "Par défaut, curl affiche seulement le corps de la réponse.",
    "",
    "Options :",
    "  -i          affiche aussi le statut et les en-têtes de la réponse",
    "  -I          envoie une requête HEAD : n'affiche que le statut et les en-têtes",
    "  -d <données> envoie des données dans le corps (ex. -d \"user=admin&pass=1234\") ; la méthode devient POST",
    "  -X <méthode> force la méthode HTTP (GET, POST, PUT...)",
    "  -H \"Nom: valeur\"  ajoute un en-tête à la requête",
    "  -L          suit les redirections (301, 302, 303, 307, 308), 50 au maximum",
    "  -s          mode silencieux : masque aussi les messages d'erreur (-S les réaffiche)",
    "",
    "Exemples :",
    "  curl http://10.10.0.10/                       affiche la page d'accueil",
    "  curl -i http://10.10.0.10/                    statut + en-têtes + page",
    "  curl -I http://10.10.0.10/                    uniquement les en-têtes (quel serveur ? quelle version ?)",
    "  curl -d \"user=admin&pass=admin\" http://10.10.0.10/login   envoie un formulaire en POST",
    "  curl -H \"X-Test: 1\" http://10.10.0.10/        ajoute un en-tête personnalisé",
    "  curl -L http://10.10.0.10/ancien              suit la redirection jusqu'à la page finale",
    "",
    "Seul HTTP est simulé (pas HTTPS). Les autres options de curl ne sont pas disponibles dans CyberLab.",
  ].join("\n"),
  run({ argv, world, events }) {
    const parsed = parseArgs(argv.slice(1));
    if ("exitCode" in parsed) return parsed;
    const o = parsed;
    if (o.urls.length === 0) return { stdout: "", stderr: NO_URL, exitCode: 2 };

    const fail = (code: number, msg: string): CommandResult => ({
      stdout: "",
      stderr: o.silent && !o.showError ? "" : `curl: ${msg}`,
      exitCode: code,
    });
    const httpsMsg = "HTTPS non simulé dans cette mission";

    let rawUrl = o.urls[0];
    let method = o.method ?? (o.head ? "HEAD" : o.data.length > 0 ? "POST" : "GET");
    let body = o.data.join("&");
    let out = "";

    for (let hop = 0; ; hop++) {
      const scheme = urlScheme(rawUrl);
      if (scheme === "https") return { stdout: out, stderr: o.silent && !o.showError ? "" : `curl: ${httpsMsg}`, exitCode: 1 };
      if (scheme !== null && scheme !== "http") {
        return fail(1, `(1) Protocol "${scheme}" not supported or disabled in libcurl`);
      }
      const url = parseUrl(rawUrl);
      if (!url) return fail(3, "(3) URL rejected: Bad hostname");

      const target = resolveHost(world, url.host);
      if (!target && !isIpv4(url.host)) return fail(6, `(6) Could not resolve host: ${url.host}`);
      const service = target?.up ? target.services.find((s) => s.port === url.port) : undefined;
      if (!target || !service?.handleHttp) {
        return fail(7, `(7) Failed to connect to ${url.host} port ${url.port} after 0 ms: Couldn't connect to server`);
      }

      const headers: Record<string, string> = {
        Host: url.port === 80 ? url.host : `${url.host}:${url.port}`,
        "User-Agent": "curl/7.88.1",
        Accept: "*/*",
      };
      if (body !== "") {
        setHeader(headers, "Content-Length", String(new TextEncoder().encode(body).length));
        setHeader(headers, "Content-Type", "application/x-www-form-urlencoded");
      }
      for (const [k, v] of o.headers) setHeader(headers, k, v);
      const isForm = /^application\/x-www-form-urlencoded/i.test(
        Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "",
      );
      const req: HttpRequest = {
        method,
        path: url.path,
        query: url.query,
        headers,
        body,
        form: isForm ? parseQuery(body) : {},
      };
      const res = service.handleHttp(req, { host: target, world, emit: (e) => events.emit(e) });
      events.emit({ type: "http_request", host: target.ip, port: url.port, method, path: url.path, status: res.status });

      if (o.head || o.include) out += formatHead(res);
      const location = Object.entries(res.headers).find(([k]) => k.toLowerCase() === "location")?.[1];
      const followed = o.follow && REDIRECTS.has(res.status) && location !== undefined;
      // Comme le vrai curl, le corps d'une redirection suivie est ignoré.
      if (!o.head && !followed) out += res.body;
      if (!followed) break;
      if (hop + 1 > MAX_REDIRECTS) return { stdout: out, stderr: o.silent && !o.showError ? "" : `curl: (47) Maximum (${MAX_REDIRECTS}) redirects followed`, exitCode: 47 };

      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(location)) rawUrl = location;
      else {
        const base = `http://${url.host}${url.port === 80 ? "" : `:${url.port}`}`;
        const dir = url.path.slice(0, url.path.lastIndexOf("/") + 1);
        rawUrl = base + (location.startsWith("/") ? location : dir + location);
      }
      if ([301, 302, 303].includes(res.status) && method === "POST") {
        method = "GET";
        body = "";
      } else if (res.status === 303 && method !== "HEAD") {
        method = "GET";
        body = "";
      }
    }
    return { stdout: out, exitCode: 0 };
  },
};

export const curlCommands: Command[] = [curl];
