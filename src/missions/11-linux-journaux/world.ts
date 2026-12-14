import { createHttpService } from "../../engine/services/http";
import type { Host, World } from "../../engine/world/types";
import { installPrograms } from "../shared/linuxSystem";
import { Vfs } from "../../engine/world/vfs";
import {
  ACCESS_LOG,
  AUTH_LOG,
  ERROR_LOG,
  HOST_IP,
  HOSTNAME,
  HOSTS_FILE,
  INDEX_HTML,
  INVENTORY_PATH,
  INVENTORY_TXT,
  RANKING_PATH,
  SYSLOG,
  TICKET_PATH,
  TICKET_TXT,
} from "./content";

const MINUTE = 60;
const HOUR = 3600;
/** Le journal couvre les 24 heures qui précèdent la partie (en secondes depuis son début). */
const SPAN = 24 * HOUR;
/** Exécution horaire de cron (hh:17:01). */
const CRON = 17 * MINUTE + 1;

/**
 * Tentatives ratées depuis Internet : adresse, nombre d'échecs (« Failed password »), début et durée de la
 * rafale (heures depuis le début du journal). Adresses des plages réservées à la documentation
 * (RFC 5737). Les trois premières sont proches : il faut compter, pas estimer à l'œil.
 */
export const ATTACKERS: { ip: string; failures: number; from: number; hours: number }[] = [
  { ip: "198.51.100.73", failures: 112, from: 14.2, hours: 3.7 },
  { ip: "203.0.113.18", failures: 103, from: 3.1, hours: 2.5 },
  { ip: "192.0.2.144", failures: 96, from: 19.0, hours: 2.4 },
  { ip: "203.0.113.205", failures: 48, from: 9.3, hours: 1.6 },
  { ip: "198.51.100.9", failures: 30, from: 0.4, hours: 1.2 },
  { ip: "192.0.2.31", failures: 17, from: 11.8, hours: 0.7 },
  { ip: "203.0.113.77", failures: 9, from: 6.6, hours: 0.3 },
  { ip: "198.51.100.240", failures: 5, from: 22.1, hours: 0.2 },
  { ip: "192.0.2.6", failures: 3, from: 17.5, hours: 0.1 },
  { ip: "203.0.113.140", failures: 2, from: 8.2, hours: 0.1 },
];

const INVALID_USERS = ["admin", "test", "user", "oracle", "ubuntu", "pi", "postgres", "git", "ftpuser", "guest", "deploy", "support"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Générateur pseudo-aléatoire à graine fixe (LCG) : le même journal à chaque partie, sans Math.random. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Date au format syslog (« Dec  9 03:12:45 »), en UTC. */
function syslogTime(d: Date): string {
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** Date au format des journaux nginx (« 09/Dec/2026:03:12:45 +0000 »). */
function nginxTime(d: Date): string {
  return `${pad(d.getUTCDate())}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}:${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`;
}

/** Ligne de journal : instant (secondes depuis le début du journal), programme (`sshd` : numéro attribué ensuite), message. */
type Line = { t: number; prog: string; msg: string };
/** Suite de lignes d'une même connexion (même numéro de processus sshd). */
type Block = { t: number; lines: { dt: number; prog: string; msg: string }[] };

function authBlocks(rand: () => number): Block[] {
  const blocks: Block[] = [];
  // Force brute : trois essais par connexion, un compte inconnu puis root, en alternance.
  ATTACKERS.forEach(({ ip, failures, from, hours }, a) => {
    const connections = Math.ceil(failures / 3);
    for (let c = 0; c < connections; c++) {
      const port = 32768 + Math.floor(rand() * 28000);
      const t = Math.floor((from + (hours * c) / connections) * HOUR + rand() * 40);
      const lines: Block["lines"] = [];
      let dt = 0;
      let last = "root";
      for (let k = c * 3; k < Math.min(failures, c * 3 + 3); k++) {
        dt += 2 + Math.floor(rand() * 3);
        if (k % 2 === 0) {
          const user = INVALID_USERS[(k / 2 + a) % INVALID_USERS.length];
          last = `invalid user ${user}`;
          lines.push({ dt, prog: "sshd", msg: `Invalid user ${user} from ${ip} port ${port}` });
          lines.push({ dt, prog: "sshd", msg: "pam_unix(sshd:auth): check pass; user unknown" });
          lines.push({ dt, prog: "sshd", msg: `pam_unix(sshd:auth): authentication failure; logname= uid=0 euid=0 tty=ssh ruser= rhost=${ip}` });
          dt += 2;
          lines.push({ dt, prog: "sshd", msg: `Failed password for invalid user ${user} from ${ip} port ${port} ssh2` });
        } else {
          last = "authenticating user root";
          lines.push({ dt, prog: "sshd", msg: `pam_unix(sshd:auth): authentication failure; logname= uid=0 euid=0 tty=ssh ruser= rhost=${ip}  user=root` });
          dt += 2;
          lines.push({ dt, prog: "sshd", msg: `Failed password for root from ${ip} port ${port} ssh2` });
        }
      }
      lines.push({ dt: dt + 1, prog: "sshd", msg: `Connection closed by ${last} ${ip} port ${port} [preauth]` });
      blocks.push({ t, lines });
    }
  });

  // Connexions légitimes du bureau (par clé), avec leur session et leurs commandes sudo.
  let session = 40;
  const login = (t: number, user: string, uid: number, ip: string, method: string, minutes: number, sudo: string[] = [], failed = 0) => {
    const port = 50000 + Math.floor(rand() * 9000);
    const lines: Block["lines"] = [];
    let dt = 0;
    for (let i = 0; i < failed; i++) {
      dt += 4;
      lines.push({ dt, prog: "sshd", msg: `Failed password for ${user} from ${ip} port ${port} ssh2` });
    }
    dt += 1;
    const sha = method === "publickey" ? ` ED25519 SHA256:${["k3Vq9", "Zt7pL", "w0Rmx", "Hc2Ns"][uid % 4]}x8bQe4mT2rYdLs1uPj6hGfA0oKcN5iEwV7zXy` : "";
    lines.push({ dt, prog: "sshd", msg: `Accepted ${method} for ${user} from ${ip} port ${port} ssh2${sha ? `:${sha}` : ""}` });
    lines.push({ dt, prog: "sshd", msg: `pam_unix(sshd:session): session opened for user ${user}(uid=${uid}) by (uid=0)` });
    const id = session++;
    lines.push({ dt, prog: "systemd-logind", msg: `New session ${id} of user ${user}.` });
    sudo.forEach((cmd, i) => {
      const at = dt + (i + 1) * 120;
      lines.push({ dt: at, prog: "sudo", msg: `  ${user} : TTY=pts/0 ; PWD=/home/${user} ; USER=root ; COMMAND=${cmd}` });
      lines.push({ dt: at, prog: "sudo", msg: `pam_unix(sudo:session): session opened for user root(uid=0) by ${user}(uid=${uid})` });
      lines.push({ dt: at + 3, prog: "sudo", msg: "pam_unix(sudo:session): session closed for user root" });
    });
    const end = dt + minutes * MINUTE;
    lines.push({ dt: end, prog: "sshd", msg: `Received disconnect from ${ip} port ${port}:11: disconnected by user` });
    lines.push({ dt: end, prog: "sshd", msg: `Disconnected from user ${user} ${ip} port ${port}` });
    lines.push({ dt: end, prog: "sshd", msg: `pam_unix(sshd:session): session closed for user ${user}` });
    lines.push({ dt: end, prog: "systemd-logind", msg: `Session ${id} logged out. Waiting for processes to exit.` });
    lines.push({ dt: end, prog: "systemd-logind", msg: `Removed session ${id}.` });
    blocks.push({ t, lines });
  };
  login(1.5 * HOUR, "sophie", 1001, "192.168.10.21", "publickey", 12, ["/usr/bin/apt update", "/usr/bin/apt upgrade"]);
  login(7.9 * HOUR, "sophie", 1001, "192.168.10.21", "publickey", 6, ["/usr/bin/systemctl reload nginx"]);
  login(12.6 * HOUR, "marc", 1002, "192.168.10.23", "password", 20, [], 2);
  login(21.3 * HOUR, "sophie", 1001, "192.168.10.21", "publickey", 4);
  for (const h of [2, 8, 14, 20]) login(h * HOUR + 30 * MINUTE, "sauvegarde", 1003, "192.168.10.30", "publickey", 3);

  // Tâches planifiées : cron ouvre une session root à chaque heure.
  for (let h = 0; h < 24; h++) {
    blocks.push({
      t: CRON + h * HOUR,
      lines: [
        { dt: 0, prog: "CRON", msg: "pam_unix(cron:session): session opened for user root(uid=0) by (uid=0)" },
        { dt: 0, prog: "CRON", msg: "pam_unix(cron:session): session closed for user root" },
      ],
    });
  }
  return blocks.filter((b) => b.t < SPAN - 5 * MINUTE);
}

/** Lignes des blocs, numéros de processus attribués dans l'ordre chronologique des connexions. */
function expand(blocks: Block[], rand: () => number): Line[] {
  let pid = 1204;
  const lines: Line[] = [];
  for (const b of [...blocks].sort((x, y) => x.t - y.t)) {
    pid += 3 + Math.floor(rand() * 40);
    const sshd = pid;
    const other = pid + 1;
    for (const l of b.lines) {
      const prog = l.prog === "sshd" ? `sshd[${sshd}]` : l.prog === "systemd-logind" ? "systemd-logind[517]" : l.prog === "sudo" ? "sudo" : `${l.prog}[${other}]`;
      lines.push({ t: b.t + l.dt, prog, msg: l.msg });
    }
  }
  // Tri stable : les lignes d'une même seconde gardent leur ordre.
  return lines.filter((l) => l.t < SPAN).sort((x, y) => x.t - y.t);
}

function render(lines: Line[], start: number): string {
  return lines.map((l) => `${syslogTime(new Date(start + l.t * 1000))} ${HOSTNAME} ${l.prog}: ${l.msg}\n`).join("");
}

/** Journal des connexions (≈ 1 500 lignes) des 24 heures qui précèdent `now` (ms). */
export function authLog(now: number): string {
  const rand = lcg(0x1f2e3d4c);
  return render(expand(authBlocks(rand), rand), logStart(now));
}

/**
 * Début du journal : 24 heures avant l'heure pleine qui précède la partie. Le contenu (lignes, ordre,
 * heures et minutes) ne dépend donc pas de l'horloge, seulement les dates ; cron tourne à hh:17:01 comme
 * dans le /etc/crontab de Debian.
 */
function logStart(now: number): number {
  return Math.floor(now / (HOUR * 1000)) * HOUR * 1000 - SPAN * 1000;
}

function syslog(now: number): string {
  const lines: Line[] = [];
  for (let h = 0; h < 24; h++) {
    const t = CRON + h * HOUR;
    lines.push({ t, prog: `CRON[${3100 + h * 61}]`, msg: "(root) CMD (cd / && run-parts --report /etc/cron.hourly)" });
    if (h % 6 === 2) {
      lines.push({ t: t + 14 * MINUTE, prog: "systemd[1]", msg: "Starting logrotate.service - Rotate log files..." });
      lines.push({ t: t + 14 * MINUTE + 1, prog: "systemd[1]", msg: "logrotate.service: Deactivated successfully." });
      lines.push({ t: t + 14 * MINUTE + 1, prog: "systemd[1]", msg: "Finished logrotate.service - Rotate log files." });
    }
  }
  lines.push({ t: 7.9 * HOUR + 125, prog: "systemd[1]", msg: "Reloading nginx.service - A high performance web server and a reverse proxy server..." });
  lines.push({ t: 7.9 * HOUR + 125, prog: "systemd[1]", msg: "Reloaded nginx.service - A high performance web server and a reverse proxy server." });
  return render(lines.sort((x, y) => x.t - y.t), logStart(now));
}

/** Visites du site : le bureau, des visiteurs, et des robots qui cherchent des pages d'administration. */
function accessLog(now: number): string {
  const rand = lcg(0x5eed0042);
  const start = logStart(now);
  const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
  const pages = ["/", "/projets", "/projets/maison-dupont", "/contact", "/equipe", "/css/style.css", "/img/logo.png"];
  const visitors = ["192.168.10.21", "192.168.10.22", "192.168.10.23", "192.0.2.57", "198.51.100.182", "203.0.113.64", "192.0.2.211"];
  const entries: { t: number; line: (d: string) => string }[] = [];
  for (let i = 0; i < 140; i++) {
    const ip = visitors[Math.floor(rand() * visitors.length)];
    const page = pages[Math.floor(rand() * pages.length)];
    const size = 1200 + Math.floor(rand() * 9000);
    entries.push({ t: Math.floor(rand() * (SPAN - 600)), line: (d) => `${ip} - - [${d}] "GET ${page} HTTP/1.1" 200 ${size} "-" "${agent}"\n` });
  }
  const probes: [string, string][] = [
    ["203.0.113.18", "/wp-login.php"],
    ["203.0.113.18", "/xmlrpc.php"],
    ["203.0.113.18", "/.env"],
    ["192.0.2.144", "/phpmyadmin/"],
    ["192.0.2.144", "/admin/"],
    ["203.0.113.205", "/.git/config"],
  ];
  probes.forEach(([ip, page], i) => {
    entries.push({ t: Math.floor((4 + i * 3.1) * HOUR), line: (d) => `${ip} - - [${d}] "GET ${page} HTTP/1.1" 404 153 "-" "Mozilla/5.0 zgrab/0.x"\n` });
  });
  return entries
    .sort((x, y) => x.t - y.t)
    .map((e) => e.line(nginxTime(new Date(start + e.t * 1000))))
    .join("");
}

/** Les trois premières lignes attendues du classement : nombre d'échecs puis adresse. */
const TOP3 = [...ATTACKERS].sort((a, b) => b.failures - a.failures).slice(0, 3);

/**
 * Contenu juste du classement (Ruling P7-R28) : ses trois premières lignes non vides sont, dans l'ordre, le
 * nombre d'échecs puis l'adresse des trois adresses les plus insistantes (format de uniq -c, espaces libres).
 */
export function rankingIsCorrect(content: string): boolean {
  const lines = content.split("\n").filter((l) => l.trim() !== "").slice(0, 3);
  return (
    lines.length === 3 &&
    lines.every((l, i) => {
      const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(l);
      return m !== null && Number(m[1]) === TOP3[i].failures && m[2] === TOP3[i].ip;
    })
  );
}

/**
 * Serveur web d'Atelier Lumen : la machine du joueur, qui est dans le groupe `adm` (lecture des
 * journaux). Les journaux couvrent les 24 heures qui précèdent la partie : l'horloge ne fixe que leurs
 * dates, jamais leur contenu ni les comptes.
 */
export function createJournauxWorld(clock: () => Date): World {
  const now = clock().getTime();
  const vfs = Vfs.fromRecord(
    {
      [TICKET_PATH]: TICKET_TXT,
      [INVENTORY_PATH]: INVENTORY_TXT,
      "/etc/hosts": HOSTS_FILE,
      "/var/www/html/index.html": INDEX_HTML,
      [AUTH_LOG]: authLog(now),
      [SYSLOG]: syslog(now),
      [ACCESS_LOG]: accessLog(now),
      [ERROR_LOG]: "",
    },
    ["/home/sophie", "/home/marc", "/home/sauvegarde", "/opt"],
  );
  const ADM = 4;
  const end = logStart(now) + SPAN * 1000;
  for (const path of [AUTH_LOG, SYSLOG]) vfs.setAttrs(path, { mode: 0o640, group: ADM, mtime: new Date(end - 4 * MINUTE * 1000) });
  vfs.setAttrs("/var/log/nginx", { mode: 0o755, group: ADM });
  for (const path of [ACCESS_LOG, ERROR_LOG]) vfs.setAttrs(path, { mode: 0o640, owner: 33, group: ADM, mtime: new Date(end - 9 * MINUTE * 1000) });
  vfs.setAttrs(TICKET_PATH, { mtime: new Date(now - 40 * MINUTE * 1000) });
  vfs.setAttrs(INVENTORY_PATH, { mtime: new Date(now - 30 * 86_400_000) });

  installPrograms(vfs, new Date(now - 120 * 86_400_000));

  const host: Host = {
    ip: HOST_IP,
    hostname: HOSTNAME,
    os: "Debian GNU/Linux 12 (bookworm)",
    up: true,
    vfs,
    services: [
      { port: 22, protocol: "tcp", name: "ssh", version: "OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)" },
      createHttpService({ version: "nginx 1.22.1" }),
    ],
    watches: [{ path: RANKING_PATH, check: "classement", test: rankingIsCorrect }],
    accounts: [
      { user: "recrue", password: "recrue", uid: 1000, gid: 1000, groups: ["adm"] },
      { user: "sophie", password: "Lumen-Sophie-Admin-9!", uid: 1001, gid: 1001, groups: ["sudo", "adm"] },
      { user: "marc", password: "Marc-Atelier-2026", uid: 1002, gid: 1002 },
      { user: "sauvegarde", password: "", uid: 1003, gid: 1003 },
    ],
  };
  return { hosts: [host], attacker: host, clock };
}
