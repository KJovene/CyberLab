import { performNetCall } from "../../net/netCalls";
import { isIpv4, resolveHost } from "../../world/network";
import { listeningServices } from "../../world/processes";
import { unsupportedOption } from "../fs";
import { checkBudget, MAX_FILE_ARGS, MAX_OUTPUT, tooManyArgs } from "../limits";
import type { Command, CommandResult } from "../types";

/**
 * `nc` (netcat traditionnel de Kali, `nc.traditional`) en client TCP : connexion à un port et affichage
 * de ce que le service envoie (bannière), ou balayage `-z`. Les messages verbeux vont sur stderr, comme
 * le vrai nc. Chaque connexion passe par le réseau simulé (`performNetCall`).
 */

/** Noms de `/etc/services` (nc les affiche entre parenthèses ; `?` si inconnu). */
const SERVICES: Record<number, string> = {
  20: "ftp-data",
  21: "ftp",
  22: "ssh",
  23: "telnet",
  25: "smtp",
  53: "domain",
  80: "http",
  110: "pop3",
  111: "sunrpc",
  139: "netbios-ssn",
  143: "imap2",
  443: "https",
  445: "microsoft-ds",
  3306: "mysql",
  3389: "ms-wbt-server",
  5432: "postgresql",
  8080: "http-alt",
};

const USAGE = "(CyberLab) usage : nc [-n] [-v] [-z] [-w secondes] <hôte> <port|début-fin>...   (tape « man nc »)";

const NO_INPUT_NOTE =
  "(CyberLab) la saisie interactive après la connexion n'est pas simulée : envoie les données par un tube (echo … | nc).";

const fail = (stderr: string): CommandResult => ({ stdout: "", stderr, exitCode: 1 });

/** Port ou plage `début-fin` ; `null` si invalide. */
function parsePorts(spec: string): [number, number] | null {
  const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(spec);
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = m[2] === undefined ? lo : Number(m[2]);
  if (lo < 1 || hi > 65535 || lo > 65535 || hi < 1) return null;
  return lo <= hi ? [lo, hi] : [hi, lo];
}

const nc: Command = {
  name: "nc",
  summary: "Ouvre une connexion TCP brute vers un port (netcat).",
  manual: [
    "nc [-n] [-v] [-z] <hôte> <port>",
    "",
    "À quoi ça sert : se connecter « à la main » à un port TCP et voir ce que le service répond.",
    "Beaucoup de services se présentent dès la connexion par une bannière (nom et version du logiciel) :",
    "c'est une façon simple d'identifier ce qui tourne sur un port (« banner grabbing »).",
    "",
    "Options :",
    "  -v  verbeux : indique si le port est ouvert (open) ou fermé (Connection refused)",
    "  -n  pas de résolution DNS : l'hôte doit être une adresse IP (affichée « (UNKNOWN) »)",
    "  -z  balayage : teste les ports sans rien envoyer (souvent avec -v et une plage, ex. 20-25)",
    "  -w <s>  délai d'attente (accepté, sans effet dans CyberLab)",
    "",
    "Exemples :",
    "  nc -nv 10.10.0.10 22        affiche la bannière du serveur SSH",
    "  nc -zv 10.10.0.10 20-25     quels ports entre 20 et 25 sont ouverts ? (ordre décroissant)",
    "  echo 'texte' | nc 10.10.0.10 80   envoie du texte au service",
    "",
    "Limites dans CyberLab : pas de mode écoute (-l), pas d'exécution (-e), pas de saisie interactive",
    "après la connexion. Les messages verbeux s'affichent comme des erreurs (stderr), comme avec le vrai nc.",
  ].join("\n"),
  run(ctx) {
    const { argv, world, events, stdin } = ctx;
    let numeric = false;
    let verbose = false;
    let scan = false;
    const positional: string[] = [];
    const args = argv.slice(1);
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (!a.startsWith("-") || a.length === 1) {
        positional.push(a);
        continue;
      }
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (ch === "n") numeric = true;
        else if (ch === "v") verbose = true;
        else if (ch === "z") scan = true;
        else if (ch === "w") {
          const value = a.length > j + 1 ? a.slice(j + 1) : args[++i];
          if (value === undefined || !/^\d+$/.test(value)) return fail(`invalid wait-time ${value ?? ""}`.trimEnd());
          break;
        } else return unsupportedOption("nc", `-${ch}`);
      }
    }
    if (positional.length === 0) return fail(USAGE);
    const [hostArg, ...portArgs] = positional;
    if (portArgs.length === 0) return fail("no port[s] to connect to");
    if (portArgs.length > MAX_FILE_ARGS) return tooManyArgs("nc");
    const ranges: [number, number][] = [];
    for (const p of portArgs) {
      const r = parsePorts(p);
      if (!r) return fail(`invalid port ${p}`);
      ranges.push(r);
    }

    if (numeric && !isIpv4(hostArg)) return fail(`Can't parse ${hostArg} as an IP address`);
    const target = resolveHost(world, hostArg);
    if (!target && !isIpv4(hostArg)) return fail(`${hostArg}: forward host lookup failed: Unknown host`);
    const ip = target?.ip ?? hostArg;
    const name = numeric || !target ? "(UNKNOWN)" : target.hostname;
    const line = (port: number, status: string) => `${name} [${ip}] ${port} (${SERVICES[port] ?? "?"})${status}`;

    if (!scan) {
      if (ranges.length > 1 || ranges[0][0] !== ranges[0][1]) {
        return fail("(CyberLab) sans -z, nc se connecte à un seul port : ajoute -z pour balayer une plage (ex. nc -zv 10.10.0.10 20-25).");
      }
      const port = ranges[0][0];
      const res = performNetCall(world, events, stdin !== "" ? { kind: "tcp", host: ip, port, send: stdin } : { kind: "tcp", host: ip, port });
      if (!res.ok) return { stdout: "", stderr: verbose ? line(port, ` : ${res.message}`) : "", exitCode: 1 };
      const stderr: string[] = verbose ? [line(port, " open")] : [];
      const received = (res.banner ?? "") + (res.body ?? "");
      if (received === "" && stdin === "") stderr.push(NO_INPUT_NOTE);
      return { stdout: received.replace(/\r\n/g, "\n"), stderr: stderr.join("\n"), exitCode: 0 };
    }

    // Services qui répondent (un service arrêté par systemctl est fermé).
    const openPorts = new Set(target ? listeningServices(target).map((s) => s.port) : []);
    // Balayage : chaque plage en ordre décroissant, comme nc.traditional.
    const lines: string[] = [];
    let size = 0;
    let anyOpen = false;
    let scanned = 0;
    for (const [lo, hi] of ranges) {
      for (let port = hi; port >= lo; port--) {
        if (++scanned % 1024 === 0) checkBudget(ctx);
        const open = target !== undefined && target.up && openPorts.has(port);
        if (open) {
          anyOpen = true;
          events.emit({ type: "port_discovered", host: ip, port });
        }
        if (!verbose || size > MAX_OUTPUT) continue;
        const l = line(port, open ? " open" : target?.up ? " : Connection refused" : " : No route to host");
        lines.push(l);
        size += l.length + 1;
      }
    }
    return { stdout: "", stderr: lines.join("\n"), exitCode: anyOpen ? 0 : 1 };
  },
};

export const ncCommands: Command[] = [nc];
