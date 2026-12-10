import type { Host } from "../../world/types";
import { commonServiceName, isIpv4, latencyMs, parsePortRanges, resolveHost } from "../../world/network";
import { unsupportedOption } from "../fs";
import type { Command, CommandResult } from "../types";
import { listeningServices } from "../../world/processes";

const DEFAULT_PORT_COUNT = 1000;
const MAX_LISTED_CLOSED = 25;
const CIDR = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})\/(\d+)$/;

const USAGE = [
  "Nmap 7.94SVN ( https://nmap.org )",
  "Usage: nmap [Scan Type(s)] [Options] {target specification}",
  "TARGET SPECIFICATION:",
  "  Can pass hostnames, IP addresses, networks (/24 only here)",
  "  Ex: web01.test.local, 10.10.0.10, 10.10.0.0/24",
  "PORT SPECIFICATION:",
  "  -p <port ranges>: Only scan specified ports",
  "    Ex: -p22; -p 22,80; -p 1-1024; -p-",
  "SCAN TECHNIQUES / OPTIONS:",
  "  -sV: Probe open ports to determine service/version info",
  "  -sn: Ping Scan - disable port scan",
  "  -Pn: Treat all hosts as online -- skip host discovery",
  "(CyberLab) Tape « man nmap » pour l'aide en français.",
].join("\n");

function formatDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

function label(h: Host | undefined, ip: string): string {
  return h ? `${h.hostname} (${ip})` : ip;
}

interface Options {
  ports: PortScan | null;
  sV: boolean;
  sn: boolean;
  Pn: boolean;
  targets: string[];
}

/** Ensemble de ports à tester, sans énumérer les plages : le coût ne dépend pas de leur taille. */
interface PortScan {
  count: number;
  has(p: number): boolean;
  /** Énumération complète (à n'appeler que si `count` est petit). */
  list(): number[];
}

function rangeScan(ranges: [number, number][], count: number): PortScan {
  return {
    count,
    has: (p) => ranges.some(([lo, hi]) => p >= lo && p <= hi),
    list() {
      const out: number[] = [];
      for (const [lo, hi] of ranges) for (let p = lo; p <= hi; p++) out.push(p);
      return out;
    },
  };
}

function listScan(ports: number[]): PortScan {
  const set = new Set(ports);
  return { count: ports.length, has: (p) => set.has(p), list: () => ports };
}

type Target = { kind: "single"; ip: string; host?: Host } | { kind: "range"; base: string };

function parseArgs(args: string[]): Options | CommandResult {
  const o: Options = { ports: null, sV: false, sn: false, Pn: false, targets: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-sV") o.sV = true;
    else if (a === "-sn") o.sn = true;
    else if (a === "-Pn") o.Pn = true;
    else if (/^-v+$/.test(a)) continue;
    else if (a === "-p" || (a.startsWith("-p") && a.length > 2)) {
      const spec = a === "-p" ? args[++i] : a.slice(2);
      const parsedPorts = spec === undefined ? null : parsePortRanges(spec);
      if (!parsedPorts) {
        return {
          stdout: "",
          stderr: 'Your port specifications are illegal.  Example of proper form: "-100,200-1024,T:3000-4000,U:60000-"\nQUITTING!',
          exitCode: 1,
        };
      }
      o.ports = rangeScan(parsedPorts.ranges, parsedPorts.count);
    } else if (a.startsWith("-") && a.length > 1) return unsupportedOption("nmap", a);
    else o.targets.push(a);
  }
  return o;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const nmap: Command = {
  name: "nmap",
  summary: "Scanne les ports et services d'une machine ou d'un réseau.",
  manual: [
    "nmap [options] <cible>",
    "",
    "À quoi ça sert : explorer un réseau. nmap repère les machines allumées et, pour chacune, les « ports »",
    "ouverts. Un port est une porte numérotée par laquelle un service (SSH, site web...) accepte les",
    "connexions : 22 pour SSH, 80 pour le web, 443 pour le web chiffré. Scanner les ports, c'est tester ces",
    "portes une à une pour savoir quels services tournent sur la machine. C'est la première étape de presque",
    "tout test d'intrusion.",
    "",
    "La cible peut être une adresse IP, un nom de machine ou un réseau /24 (256 adresses).",
    "",
    "Lecture du résultat : « open » = un service écoute, « closed » = la machine répond mais personne n'écoute,",
    "« filtered » = un pare-feu empêche de savoir.",
    "",
    "Options :",
    "  -p <ports>  ne teste que ces ports : -p 80, -p 22,80, -p 1-1024, ou -p- pour les 65535",
    "              (par défaut nmap teste les 1000 ports les plus courants)",
    "  -sV         détecte le logiciel et la version derrière chaque port ouvert (ex. OpenSSH 8.9p1)",
    "  -sn         découverte seule : liste les machines allumées, sans scanner leurs ports",
    "  -Pn         ne vérifie pas d'abord que la machine répond : utile si un pare-feu bloque le ping",
    "  -v          plus de détails (accepté, sans effet ici)",
    "",
    "Exemples :",
    "  nmap 10.10.0.10             scan des 1000 ports courants d'une machine",
    "  nmap -sV 10.10.0.10         idem, avec les versions des services",
    "  nmap -p 80 10.10.0.10       teste uniquement le port 80",
    "  nmap -sn 10.10.0.0/24       quelles machines sont allumées dans le réseau ?",
    "  nmap -Pn 10.10.0.99         scanne même si la machine ne répond pas au ping",
    "",
    "Les autres options de nmap (détection d'OS, scripts, etc.) ne sont pas simulées dans CyberLab.",
    "N'oublie pas : ne scanne que des machines pour lesquelles tu as une autorisation.",
  ].join("\n"),
  run({ argv, world, events }) {
    const parsed = parseArgs(argv.slice(1));
    if ("exitCode" in parsed) return parsed;
    const opts = parsed;
    if (opts.targets.length === 0) return { stdout: USAGE + "\n", exitCode: 1 };

    // Résolution des cibles.
    const targets: Target[] = [];
    const failed: string[] = [];
    for (const t of opts.targets) {
      const cidr = CIDR.exec(t);
      if (cidr && isIpv4(`${cidr[1]}.${cidr[2]}`)) {
        if (cidr[3] !== "24") {
          return {
            stdout: "",
            stderr: `nmap: masque '/${cidr[3]}' non simulé dans CyberLab (seul /24 est disponible). Tape « man nmap » pour les options disponibles.`,
            exitCode: 2,
          };
        }
        targets.push({ kind: "range", base: cidr[1] });
        continue;
      }
      const host = resolveHost(world, t);
      if (host) targets.push({ kind: "single", ip: host.ip, host });
      else if (isIpv4(t)) targets.push({ kind: "single", ip: t });
      else failed.push(t);
    }

    let out = `Starting Nmap 7.94SVN ( https://nmap.org ) at ${formatDate(world.clock())}\n`;
    let err = "";
    for (const f of failed) err += `Failed to resolve "${f}".\n`;
    if (targets.length === 0) {
      err += "WARNING: No targets were specified, so 0 hosts scanned.";
      out += "Nmap done: 0 IP addresses (0 hosts up) scanned in 0.03 seconds\n";
      return { stdout: out, stderr: err, exitCode: 0 };
    }

    // Hôtes à rapporter, dans l'ordre des cibles puis des IP.
    let totalAddresses = 0;
    let downProbed = 0;
    let rangeSweep = false;
    const reports: { ip: string; host?: Host; alive: boolean }[] = [];
    for (const t of targets) {
      if (t.kind === "single") {
        totalAddresses += 1;
        const alive = t.host?.up === true;
        if (alive || opts.Pn) reports.push({ ip: t.ip, host: t.host, alive });
        else downProbed += 1;
      } else {
        totalAddresses += 256;
        rangeSweep = true;
        const inRange = world.hosts
          .filter((h) => h.up && h.ip.startsWith(`${t.base}.`))
          .sort((a, b) => Number(a.ip.split(".")[3]) - Number(b.ip.split(".")[3]));
        for (const h of inRange) reports.push({ ip: h.ip, host: h, alive: true });
      }
    }

    const hostsUp = reports.length;
    let elapsedMs = 100;
    const parts: string[] = [];
    let anyDetection = false;
    for (const r of reports) {
      const lat = latencyMs(r.ip);
      elapsedMs += Math.round(lat * (opts.sn ? 20 : 200)) + (opts.sV && !opts.sn && r.alive ? 600 : 0);
      let rep = `Nmap scan report for ${label(r.host, r.ip)}\n`;
      rep += r.alive ? `Host is up (${(lat / 1000).toPrecision(2)}s latency).\n` : "Host is up.\n";
      if (r.alive) events.emit({ type: "host_discovered", host: r.ip });
      if (!opts.sn) {
        rep += scanPorts(r, opts, events);
        if (opts.sV) anyDetection = true;
      }
      parts.push(opts.sn ? rep : rep + "\n");
    }
    if (downProbed > 0) elapsedMs += 3000;
    else if (rangeSweep) elapsedMs += 1000;

    out += parts.join("");
    if (downProbed > 0 && targets.length === 1 && reports.length === 0) {
      out += "Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn\n";
    }
    if (anyDetection) {
      out += "Service detection performed. Please report any incorrect results at https://nmap.org/submit/ .\n";
    }
    out += `Nmap done: ${plural(totalAddresses, "IP address", "IP addresses")} (${plural(hostsUp, "host", "hosts")} up) scanned in ${(elapsedMs / 1000).toFixed(2)} seconds\n`;
    return { stdout: out, stderr: err.trimEnd() || undefined, exitCode: 0 };
  },
};

function scanPorts(
  r: { ip: string; host?: Host; alive: boolean },
  opts: Options,
  events: { emit(e: { type: "port_discovered"; host: string; port: number }): void },
): string {
  const scanned = opts.ports ?? listScan(defaultPorts(r.host));
  const services = new Map((r.alive && r.host ? listeningServices(r.host) : []).map((s) => [s.port, s]));
  const open = [...services.keys()].filter((p) => scanned.has(p)).sort((a, b) => a - b);
  const othersCount = scanned.count - open.length;
  const otherState = r.alive ? "closed" : "filtered";
  const reason = r.alive ? "reset" : "no-response";
  const name = label(r.host, r.ip);
  for (const p of open) events.emit({ type: "port_discovered", host: r.ip, port: p });

  const collapse = othersCount > MAX_LISTED_CLOSED;
  let out = "";
  if (open.length === 0 && collapse) {
    return `All ${scanned.count} scanned ports on ${name} are in ignored states.\nNot shown: ${othersCount} ${otherState} tcp ports (${reason})\n`;
  }
  if (collapse) out += `Not shown: ${othersCount} ${otherState} tcp ports (${reason})\n`;

  const rows: { port: string; state: string; service: string; version: string }[] = [];
  const listed = collapse ? [] : scanned.list().filter((p) => !services.has(p));
  for (const p of [...open, ...listed].sort((a, b) => a - b)) {
    const s = services.get(p);
    rows.push({
      port: `${p}/tcp`,
      state: s ? "open" : otherState,
      service: s ? s.name : commonServiceName(p),
      version: s && opts.sV ? s.version : "",
    });
  }
  const portW = Math.max("PORT".length, ...rows.map((x) => x.port.length)) + 1;
  const stateW = Math.max(6, ...rows.map((x) => x.state.length + 1));
  const withVersion = opts.sV;
  const svcW = Math.max("SERVICE".length, ...rows.map((x) => x.service.length)) + 1;
  const line = (p: string, st: string, sv: string, ver: string): string =>
    (p.padEnd(portW) + st.padEnd(stateW) + (withVersion ? sv.padEnd(svcW) + ver : sv)).trimEnd() + "\n";
  out += line("PORT", "STATE", "SERVICE", "VERSION");
  for (const x of rows) out += line(x.port, x.state, x.service, x.version);

  if (opts.sV && open.length > 0 && r.host && /linux|ubuntu/i.test(r.host.os)) {
    out += "Service Info: OS: Linux; CPE: cpe:/o:linux:linux_kernel\n";
  }
  return out;
}

/** Les 1000 ports par défaut incluent tous les ports de service des cibles ; le reste est fictif. */
function defaultPorts(host: Host | undefined): number[] {
  const own = (host?.services ?? []).map((s) => s.port);
  const set = new Set(own);
  for (let p = 1; set.size < DEFAULT_PORT_COUNT; p++) set.add(p);
  return [...set].sort((a, b) => a - b);
}

export const nmapCommands: Command[] = [nmap];
