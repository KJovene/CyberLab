import { connect, formatResponseHead, sendHttp } from "../../net/netCalls";
import { parseUrl, urlScheme } from "../../services/http";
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

const curl: Command = {
  name: "curl",
  summary: "Envoie une requête HTTP et affiche la réponse.",
  manual: {
    synopsis: ["curl [-iIsSL] [-X méthode] [-d données] [-H en-tête] url"],
    description: [
      "curl parle à un site web en ligne de commande. Une requête HTTP demande une page (GET) ou envoie des données (POST) ; le serveur répond par un code de statut (200 succès, 404 introuvable, 401 non autorisé, 301 et 302 redirection), des en-têtes et un corps (le contenu de la page).",
      "Par défaut, curl affiche seulement le corps de la réponse.",
    ],
    options: [
      ["-i", "affiche aussi le statut et les en-têtes de la réponse (aussi --include)."],
      ["-I", "requête HEAD : seulement le statut et les en-têtes (aussi --head)."],
      ["-d données", "envoie des données dans le corps, par exemple -d 'user=admin&pass=1234' ; la méthode devient POST (aussi --data)."],
      ["-X méthode", "force la méthode HTTP : GET, POST, PUT… (aussi --request)."],
      ["-H 'Nom: valeur'", "ajoute un en-tête à la requête (aussi --header)."],
      ["-L", "suit les redirections, 50 au plus (aussi --location)."],
      ["-s", "silencieux : masque la progression et les erreurs (aussi --silent) ; -S réaffiche les erreurs (aussi --show-error)."],
    ],
    notSimulated: "HTTPS, -o et -O (enregistrer dans un fichier : utilise > fichier), -d @fichier, -u, -b, -c, -k, -v.",
    examples: [
      ["curl http://10.10.0.10/", "la page d'accueil."],
      ["curl -I http://10.10.0.10/", "seulement les en-têtes : quel serveur, quelle version ?"],
      ["curl http://10.10.0.10/robots.txt", "les pages que le site demande de ne pas indexer."],
      ["curl -d 'user=admin&pass=admin' http://10.10.0.10/login", "envoie un formulaire en POST."],
    ],
    seeAlso: ["nmap", "nc", "node"],
  },
  run({ argv, world, events, host }) {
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

      const conn = connect(world, url.host, url.port, host);
      if (!conn.ok && conn.error === "unresolved") return fail(6, `(6) Could not resolve host: ${url.host}`);
      if (!conn.ok || !conn.service.handleHttp) {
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
      const res = sendHttp(world, events, conn.host, conn.service, {
        method,
        path: url.path,
        query: url.query,
        headers,
        body,
      });

      if (o.head || o.include) out += formatResponseHead(res);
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
