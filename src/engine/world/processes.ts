import type { Cred } from "./perm";
import { readText } from "./readText";
import type { Host, HostSystem, LoginRecord, Proc, Service, UnitRuntime, World } from "./types";
import { credFor } from "./users";

/**
 * Processus, services (unités systemd) et réseau local d'une machine simulée.
 *
 * Chaque machine reçoit à sa préparation (`prepareSystems`, une fois) une table de processus : init et
 * quelques threads du noyau, les démons de base (journald, udevd, cron, logind, getty), un processus par
 * service en écoute (`Host.services` : sshd, apache2, nginx, vsftpd…), puis ceux que la mission déclare
 * (`Host.processes`). Les numéros sont attribués dans un ordre fixe et ne sont jamais réutilisés : le
 * suivant part du plus grand numéro déclaré ou généré. Tout est donnée simple dans `Host.processes` et
 * `Host.system` : le même journal d'actions redonne la même table.
 *
 * Un service arrêté (`systemctl stop`, processus principal tué) n'écoute plus : `connect`, `nmap`, `nc`
 * le voient fermé (`isListening`) ; redémarré, il répond de nouveau.
 */

/** Processus par machine au plus : au-delà, plus aucun n'est créé (comme un `fork` refusé). */
export const MAX_PROCS = 1000;
/** Mémoire de chaque machine (Kio, `%MEM` de `ps`). */
export const MEM_TOTAL_KB = 2_013_920;

// ———————————————————————————————————————— signaux (Linux x86-64)

const SIGNALS: Record<number, string> = {
  1: "HUP",
  2: "INT",
  3: "QUIT",
  4: "ILL",
  5: "TRAP",
  6: "ABRT",
  7: "BUS",
  8: "FPE",
  9: "KILL",
  10: "USR1",
  11: "SEGV",
  12: "USR2",
  13: "PIPE",
  14: "ALRM",
  15: "TERM",
  16: "STKFLT",
  17: "CHLD",
  18: "CONT",
  19: "STOP",
  20: "TSTP",
  21: "TTIN",
  22: "TTOU",
  23: "URG",
  24: "XCPU",
  25: "XFSZ",
  26: "VTALRM",
  27: "PROF",
  28: "WINCH",
  29: "IO",
  30: "PWR",
  31: "SYS",
};
const ALIASES: Record<string, number> = { IOT: 6, CLD: 17, POLL: 29 };
export const SIGRTMIN = 34;
export const SIGRTMAX = 64;

/** Nom d'un signal sans `SIG` (`KILL`, `RTMIN+3`), ou `null` (0 ou hors limites). */
export function signalName(n: number): string | null {
  if (SIGNALS[n]) return SIGNALS[n];
  if (n < SIGRTMIN || n > SIGRTMAX) return null;
  if (n === SIGRTMIN) return "RTMIN";
  if (n === SIGRTMAX) return "RTMAX";
  return n - SIGRTMIN <= 15 ? `RTMIN+${n - SIGRTMIN}` : `RTMAX-${SIGRTMAX - n}`;
}

/** Numéro d'un signal (`9`, `KILL`, `SIGKILL`, `kill`, `RTMIN+1`), ou `null`. */
export function signalNumber(spec: string): number | null {
  if (/^\d+$/.test(spec)) {
    const n = Number(spec);
    return n === 0 || signalName(n) !== null ? n : null;
  }
  let s = spec.toUpperCase();
  if (s.startsWith("SIG")) s = s.slice(3);
  if (ALIASES[s] !== undefined) return ALIASES[s];
  for (let n = 1; n <= SIGRTMAX; n++) if (signalName(n) === s) return n;
  const rt = /^RT(MIN|MAX)([+-])(\d{1,2})$/.exec(s);
  if (rt) {
    const n = rt[1] === "MIN" ? SIGRTMIN + (rt[2] === "+" ? Number(rt[3]) : -Number(rt[3])) : SIGRTMAX + (rt[2] === "-" ? -Number(rt[3]) : Number(rt[3]));
    if (n >= SIGRTMIN && n <= SIGRTMAX) return n;
  }
  return null;
}

/** Texte de `strsignal` (« Killed », « Terminated ») : ce que bash ou su affichent. */
export function signalText(n: number): string {
  const texts: Record<number, string> = {
    1: "Hangup",
    2: "Interrupt",
    3: "Quit",
    4: "Illegal instruction",
    5: "Trace/breakpoint trap",
    6: "Aborted",
    7: "Bus error",
    8: "Floating point exception",
    9: "Killed",
    10: "User defined signal 1",
    11: "Segmentation fault",
    12: "User defined signal 2",
    13: "Broken pipe",
    14: "Alarm clock",
    15: "Terminated",
    16: "Stack fault",
    24: "CPU time limit exceeded",
    25: "File size limit exceeded",
    26: "Virtual timer expired",
    27: "Profiling timer expired",
    29: "I/O possible",
    30: "Power failure",
    31: "Bad system call",
  };
  return texts[n] ?? `Real-time signal ${n - SIGRTMIN}`;
}

/** Action par défaut d'un signal : ignoré, arrêt, reprise, ou fin du processus. */
function defaultAction(sig: number): "ign" | "stop" | "cont" | "term" {
  if (sig === 17 || sig === 23 || sig === 28) return "ign";
  if (sig === 18) return "cont";
  if (sig >= 19 && sig <= 22) return "stop";
  return "term";
}

/** Fin « propre » pour systemd (le service n'est pas relancé par `Restart=on-failure`). */
const CLEAN_SIGNALS = new Set([1, 2, 13, 15]);

// ———————————————————————————————————————— noms et formes

/** Nom court du processus (`comm` : 15 caractères au plus) : `sshd`, `apache2`, `bash`, `kthreadd`. */
export function comm(p: Pick<Proc, "command" | "kernel">): string {
  if (p.kernel) return p.command.replace(/^\[|\]$/g, "").slice(0, 15);
  const first = p.command.split(" ")[0] ?? "";
  return first.replace(/^-/, "").replace(/:$/, "").replace(/^.*\//, "").slice(0, 15);
}

const SHELLS = new Set(["bash", "sh", "dash", "zsh", "rbash"]);

/** Shell interactif (un terminal) : il ignore `SIGTERM`, `SIGINT`, `SIGQUIT` et les arrêts du clavier. */
export function isInteractiveShell(p: Proc): boolean {
  return p.tty !== undefined && SHELLS.has(comm(p));
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

// ———————————————————————————————————————— noyau

/** Version du noyau d'une machine, déduite de son système (`uname -r`, `uname -v`). */
export function kernelOf(host: Host): { release: string; version: string } {
  const os = host.os.toLowerCase();
  if (os.includes("kali")) return { release: "6.11.2-amd64", version: "#1 SMP PREEMPT_DYNAMIC Kali 6.11.2-1kali1 (2024-10-15)" };
  if (/ubuntu 2[45]/.test(os)) return { release: "6.8.0-49-generic", version: "#49-Ubuntu SMP PREEMPT_DYNAMIC Mon Nov  4 02:06:24 UTC 2024" };
  if (os.includes("ubuntu 22")) return { release: "5.15.0-91-generic", version: "#101-Ubuntu SMP Tue Nov 14 13:30:08 UTC 2023" };
  if (os.includes("ubuntu")) return { release: "5.4.0-167-generic", version: "#184-Ubuntu SMP Tue Oct 31 09:21:49 UTC 2023" };
  return { release: "6.1.0-27-amd64", version: "#1 SMP PREEMPT_DYNAMIC Debian 6.1.115-1 (2024-11-01)" };
}

// ———————————————————————————————————————— unités systemd

type ProcSpec = { user: string; command: string; vsz: number; rss: number; stat: string; tty?: string };

export interface UnitSpec {
  name: string;
  /** Absente : systemd affiche le nom de l'unité seul. */
  description?: string;
  docs: string[];
  path: string;
  enable: "enabled" | "static";
  restart: "no" | "on-failure" | "on-abort" | "always";
  /** `ExecStartPre` affichée par `systemctl status`. */
  pre?: string;
  /** Le premier est le processus principal, les suivants ses enfants. */
  procs: ProcSpec[];
  /** Sockets d'écoute (par port de service). */
  listen: { addr: "0.0.0.0" | "[::]" | "*"; backlog: number; fd: number }[];
}

const SYSTEM_UNITS: UnitSpec[] = [
  {
    name: "systemd-journald",
    description: "Journal Service",
    docs: ["man:systemd-journald.service(8)", "man:journald.conf(5)"],
    path: "/lib/systemd/system/systemd-journald.service",
    enable: "static",
    restart: "always",
    procs: [{ user: "root", command: "/lib/systemd/systemd-journald", vsz: 41484, rss: 14848, stat: "Ss" }],
    listen: [],
  },
  {
    name: "systemd-udevd",
    description: "Rule-based Manager for Device Events and Files",
    docs: ["man:systemd-udevd.service(8)", "man:udev(7)"],
    path: "/lib/systemd/system/systemd-udevd.service",
    enable: "static",
    restart: "always",
    procs: [{ user: "root", command: "/lib/systemd/systemd-udevd", vsz: 25476, rss: 6464, stat: "Ss" }],
    listen: [],
  },
  {
    name: "cron",
    description: "Regular background program processing daemon",
    docs: ["man:cron(8)"],
    path: "/lib/systemd/system/cron.service",
    enable: "enabled",
    restart: "on-failure",
    procs: [{ user: "root", command: "/usr/sbin/cron -f", vsz: 6608, rss: 2732, stat: "Ss" }],
    listen: [],
  },
  {
    name: "systemd-logind",
    description: "User Login Management",
    docs: ["man:sd-login(3)", "man:systemd-logind.service(8)", "man:logind.conf(5)", "man:org.freedesktop.login1(5)"],
    path: "/lib/systemd/system/systemd-logind.service",
    enable: "static",
    restart: "always",
    procs: [{ user: "root", command: "/lib/systemd/systemd-logind", vsz: 25324, rss: 7988, stat: "Ss" }],
    listen: [],
  },
  {
    name: "getty@tty1",
    description: "Getty on tty1",
    docs: ["man:agetty(8)", "man:systemd-getty-generator(8)"],
    path: "/lib/systemd/system/getty@.service",
    enable: "enabled",
    restart: "always",
    procs: [{ user: "root", command: "/sbin/agetty -o -p -- \\u --noclear - linux", vsz: 5868, rss: 1052, stat: "Ss+", tty: "tty1" }],
    listen: [],
  },
];

/** Unité d'un service en écoute, d'après son nom et sa version (`OpenSSH…` → `ssh`, `Apache…` → `apache2`). */
export function unitOfService(s: Pick<Service, "name" | "version">): string {
  const v = s.version.toLowerCase();
  if (s.name === "ssh" || v.includes("openssh")) return "ssh";
  if (v.includes("apache")) return "apache2";
  if (v.includes("nginx")) return "nginx";
  if (v.includes("vsftpd") || s.name === "ftp") return "vsftpd";
  if (v.includes("mariadb")) return "mariadb";
  if (v.includes("mysql")) return "mysql";
  return s.name;
}

function serviceSpec(name: string): UnitSpec {
  const enabled = { enable: "enabled" as const, path: `/lib/systemd/system/${name}.service` };
  switch (name) {
    case "ssh":
      return {
        name,
        ...enabled,
        description: "OpenBSD Secure Shell server",
        docs: ["man:sshd(8)", "man:sshd_config(5)"],
        restart: "on-failure",
        pre: "/usr/sbin/sshd -t",
        procs: [{ user: "root", command: "sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups", vsz: 15432, rss: 9216, stat: "Ss" }],
        listen: [
          { addr: "0.0.0.0", backlog: 128, fd: 3 },
          { addr: "[::]", backlog: 128, fd: 4 },
        ],
      };
    case "apache2":
      return {
        name,
        ...enabled,
        description: "The Apache HTTP Server",
        docs: ["https://httpd.apache.org/docs/2.4/"],
        restart: "on-abort",
        procs: [
          { user: "root", command: "/usr/sbin/apache2 -k start", vsz: 6644, rss: 4688, stat: "Ss" },
          { user: "www-data", command: "/usr/sbin/apache2 -k start", vsz: 1998736, rss: 4344, stat: "Sl" },
          { user: "www-data", command: "/usr/sbin/apache2 -k start", vsz: 1998736, rss: 4344, stat: "Sl" },
        ],
        listen: [{ addr: "*", backlog: 511, fd: 4 }],
      };
    case "nginx":
      return {
        name,
        ...enabled,
        description: "A high performance web server and a reverse proxy server",
        docs: ["man:nginx(8)"],
        restart: "no",
        pre: "/usr/sbin/nginx -t -q -g 'daemon on; master_process on;'",
        procs: [
          { user: "root", command: "nginx: master process /usr/sbin/nginx -g daemon on; master_process on;", vsz: 10348, rss: 1584, stat: "Ss" },
          { user: "www-data", command: "nginx: worker process", vsz: 10984, rss: 3528, stat: "S" },
        ],
        listen: [
          { addr: "0.0.0.0", backlog: 511, fd: 6 },
          { addr: "[::]", backlog: 511, fd: 7 },
        ],
      };
    case "vsftpd":
      return {
        name,
        ...enabled,
        description: "vsftpd FTP server",
        docs: [],
        restart: "no",
        pre: "/bin/mkdir -p /var/run/vsftpd/empty",
        procs: [{ user: "root", command: "/usr/sbin/vsftpd /etc/vsftpd.conf", vsz: 6820, rss: 2524, stat: "Ss" }],
        listen: [{ addr: "*", backlog: 32, fd: 3 }],
      };
    case "mysql":
      return {
        name,
        ...enabled,
        description: "MySQL Community Server",
        docs: ["man:mysqld(8)", "http://dev.mysql.com/doc/refman/en/using-systemd.html"],
        restart: "on-failure",
        pre: "/usr/share/mysql/mysql-systemd-start pre",
        procs: [{ user: "mysql", command: "/usr/sbin/mysqld", vsz: 1780412, rss: 365448, stat: "Ssl" }],
        listen: [{ addr: "0.0.0.0", backlog: 151, fd: 23 }],
      };
    case "mariadb":
      return {
        name,
        ...enabled,
        description: "MariaDB 10.11.6 database server",
        docs: ["man:mariadbd(8)", "https://mariadb.com/kb/en/library/systemd/"],
        restart: "on-abort",
        procs: [{ user: "mysql", command: "/usr/sbin/mariadbd", vsz: 1050416, rss: 92836, stat: "Ssl" }],
        listen: [{ addr: "0.0.0.0", backlog: 80, fd: 19 }],
      };
    default:
      return {
        name,
        enable: "enabled",
        path: `/etc/systemd/system/${name}.service`,
        docs: [],
        restart: "no",
        procs: [{ user: "root", command: `/usr/local/bin/${name}`, vsz: 12052, rss: 4096, stat: "Ss" }],
        listen: [{ addr: "0.0.0.0", backlog: 128, fd: 3 }],
      };
  }
}

/** Unités de la machine : démons de base, services en écoute, unités des processus déclarés. */
export function unitsOf(host: Host): Map<string, UnitSpec> {
  const units = new Map<string, UnitSpec>(SYSTEM_UNITS.map((u) => [u.name, u]));
  for (const s of host.services) {
    const name = unitOfService(s);
    if (!units.has(name)) units.set(name, localUnit(host, serviceSpec(name)));
  }
  for (const name of Object.keys(host.system?.templates ?? {})) {
    if (!units.has(name)) units.set(name, localUnit(host, { ...serviceSpec(name), listen: [] }));
  }
  return units;
}

/**
 * Unité installée par l'administrateur (/etc/systemd/system) : sa description est celle de son fichier
 * (`Description=`), comme systemd l'affiche dans `systemctl status`.
 */
function localUnit(host: Host, spec: UnitSpec): UnitSpec {
  if (spec.description !== undefined || !spec.path.startsWith("/etc/systemd/system/")) return spec;
  const text = readText(host, spec.path);
  const m = text === null ? null : /^Description=(.+)$/m.exec(text);
  return m ? { ...spec, description: m[1].trim() } : spec;
}

// ———————————————————————————————————————— préparation

const KERNEL_THREADS: [number, string, string][] = [
  [3, "rcu_gp", "I<"],
  [4, "rcu_par_gp", "I<"],
  [5, "slub_flushwq", "I<"],
  [6, "netns", "I<"],
  [8, "kworker/0:0H-events_highpri", "I<"],
  [10, "mm_percpu_wq", "I<"],
  [11, "rcu_tasks_kthread", "I"],
  [13, "ksoftirqd/0", "S"],
  [14, "rcu_preempt", "I"],
  [15, "migration/0", "S"],
  [17, "cpuhp/0", "S"],
  [22, "kdevtmpfs", "S"],
  [28, "kswapd0", "S"],
];

/** `%MEM` d'une mémoire résidente (dixièmes tronqués, comme procps). */
export const memOf = (rss: number) => Math.floor((rss * 1000) / MEM_TOTAL_KB) / 10;

/** Temps depuis le démarrage (s) : quelques minutes pour la machine du joueur, des jours pour les autres. */
function uptimeOf(host: Host, player: boolean): number {
  return player ? 14 * 60 + 23 : 2 * 86400 + (hash(host.ip) % (9 * 86400));
}

/**
 * Prépare les tables de processus de toutes les machines (une seule fois par machine), avec l'heure
 * du monde comme référence du démarrage.
 */
export function prepareSystems(world: World): void {
  const now = world.clock().getTime();
  const hosts = world.hosts.includes(world.attacker) ? world.hosts : [world.attacker, ...world.hosts];
  for (const h of hosts) prepareSystem(h, now, h === world.attacker);
}

/** Prépare la table d'une machine (sans effet si déjà faite). */
export function prepareSystem(host: Host, now: number, player = false): HostSystem {
  if (host.system) return host.system;
  const declared = (host.processes ?? []).slice(0, MAX_PROCS).map((p) => ({ ...p }));
  const used = new Set(declared.map((p) => p.pid));
  const boot = host.bootedAt?.getTime() ?? now - uptimeOf(host, player) * 1000;
  const table: Proc[] = [];
  const take = (preferred: number) => {
    let pid = preferred;
    while (used.has(pid)) pid++;
    used.add(pid);
    return pid;
  };
  const at = (s: number) => new Date(boot + s * 1000);
  table.push({ pid: take(1), ppid: 0, user: "root", command: "/sbin/init", startedAt: at(0), cpu: 0, mem: memOf(12960), stat: "Ss", vsz: 168120, rss: 12960 });
  const kthreadd = take(2);
  table.push({ pid: kthreadd, ppid: 0, user: "root", command: "[kthreadd]", startedAt: at(0), cpu: 0, mem: 0, stat: "S", kernel: true, vsz: 0, rss: 0 });
  for (const [pid, name, stat] of KERNEL_THREADS) {
    table.push({ pid: take(pid), ppid: kthreadd, user: "root", command: `[${name}]`, startedAt: at(0), cpu: 0, mem: 0, stat, kernel: true, vsz: 0, rss: 0 });
  }

  const templates: Record<string, Proc[]> = {};
  for (const p of declared) if (p.service !== undefined) (templates[p.service] ??= []).push({ ...p });
  const system: HostSystem = { bootedAt: boot, nextPid: 0, respawns: [], units: {}, templates, logins: [] };
  host.system = system;

  const units = unitsOf(host);
  const firstPids: Record<string, number> = { "systemd-journald": 233, "systemd-udevd": 262, cron: 512, "systemd-logind": 517, "getty@tty1": 540 };
  let nextService = 600;
  let offset = 2;
  for (const [name, spec] of units) {
    const start = at(offset++);
    if (templates[name]) {
      const main = mainOfTemplates(templates[name]);
      system.units[name] = { state: "active", since: main.startedAt.getTime(), activeSince: main.startedAt.getTime(), mainPid: main.pid };
      continue;
    }
    const first = firstPids[name] ?? nextService;
    const prePid = spec.pre ? take(first - 1) : undefined;
    let main = -1;
    spec.procs.forEach((ps, i) => {
      const pid = take(i === 0 ? first : main + i);
      if (i === 0) main = pid;
      table.push(fromSpec(ps, pid, i === 0 ? 1 : main, start, name));
    });
    if (firstPids[name] === undefined) nextService = Math.max(nextService, main + spec.procs.length) + 7;
    system.units[name] = { state: "active", since: start.getTime(), activeSince: start.getTime(), mainPid: main, ...(prePid !== undefined ? { prePid } : {}) };
  }
  // Processus déclarés dans la limite de la table (le système d'abord).
  table.push(...declared.slice(0, Math.max(0, MAX_PROCS - table.length)));
  table.sort((a, b) => a.pid - b.pid);
  system.nextPid = Math.max(0, ...table.map((p) => p.pid)) + 1;
  host.processes = table;
  writeCrontabs(host, (user) => credFor(host, user)?.uid);
  return system;
}

function fromSpec(ps: ProcSpec, pid: number, ppid: number, start: Date, unit: string): Proc {
  return { pid, ppid, user: ps.user, command: ps.command, startedAt: start, cpu: 0, mem: memOf(ps.rss), stat: ps.stat, vsz: ps.vsz, rss: ps.rss, service: unit, ...(ps.tty ? { tty: ps.tty } : {}) };
}

/** Processus principal parmi ceux déclarés pour une unité : celui dont le parent n'en fait pas partie. */
function mainOfTemplates(procs: Proc[]): Proc {
  const pids = new Set(procs.map((p) => p.pid));
  return procs.find((p) => !pids.has(p.ppid)) ?? procs[0];
}

/**
 * Table de la machine, préparée au besoin, avec les relances `respawn` dues (pas d'horloge passé). Les
 * relances ne sont évaluées qu'une fois par pas d'horloge et par machine ; `charge` reçoit le nombre de
 * caractères de crontabs lus pour les décider (travail de la ligne de la commande qui consulte la table) ;
 * `onRespawn` reçoit chaque processus relancé par cron (pas les ouvriers d'un service). Le shell les évalue
 * au début de chaque ligne (`ShellSession`, événement `process_respawned`) : les autres consultations du même
 * pas n'ont plus rien à relancer.
 */
export function procTable(host: Host, now: number, charge?: (chars: number) => void, onRespawn?: (p: Proc) => void): Proc[] {
  const system = prepareSystem(host, now);
  if (system.respawns.length > 0 && system.respawnSync !== now) {
    system.respawnSync = now;
    syncRespawns(host, system, now, charge, onRespawn);
  }
  return host.processes!;
}

function syncRespawns(host: Host, system: HostSystem, now: number, charge?: (chars: number) => void, onRespawn?: (p: Proc) => void): void {
  const waiting: HostSystem["respawns"] = [];
  const read = cronReader(host, charge);
  for (const r of system.respawns) {
    if (r.worker) {
      // Ouvrier : relancé si son maître tourne encore ; sinon oublié (l'unité s'est arrêtée).
      const rt = r.proc.service !== undefined ? system.units[r.proc.service] : undefined;
      const master = rt?.state === "active" && rt.mainPid === r.proc.ppid && host.processes!.some((p) => p.pid === r.proc.ppid);
      if (!master) continue;
      if (now <= r.at || !addProc(host, { ...r.proc, startedAt: new Date(now) })) waiting.push(r);
      continue;
    }
    if (now <= r.at || !cronAllows(host, r.proc, read)) {
      waiting.push(r);
      continue;
    }
    const table = host.processes!;
    const ppid = table.some((p) => p.pid === r.proc.ppid) ? r.proc.ppid : 1;
    const { stopped: _s, pending: _p, ...base } = r.proc;
    void _s;
    void _p;
    const started = addProc(host, { ...base, ppid, startedAt: new Date(now) });
    if (!started) waiting.push(r);
    else onRespawn?.(started);
  }
  system.respawns = waiting;
}

/** Lecture des crontabs pendant une évaluation : chaque fichier lu une fois, sa taille comptée. */
function cronReader(host: Host, charge?: (chars: number) => void): (path: string) => string | null {
  const cache = new Map<string, string | null>();
  return (path) => {
    if (cache.has(path)) return cache.get(path)!;
    const content = readText(host, path);
    cache.set(path, content);
    if (content !== null) charge?.(content.length);
    return content;
  };
}

/**
 * Une tâche de cette crontab lance une commande qui contient `text` : ni commentaire, ni ligne vide, ni réglage
 * (`NOM=valeur`, comme `SHELL=/bin/bash` : cron ne l'exécute pas), ni `@reboot` (au démarrage seulement). `user` : crontab du système (/etc/crontab,
 * /etc/cron.d), dont le 6e champ (le 2e après `@hourly`…) est l'utilisateur, qui doit valoir `user` ; sans lui,
 * crontab d'un utilisateur (pas de champ utilisateur). Recherche par `indexOf` : seules les lignes qui
 * contiennent le texte sont examinées.
 */
export function cronLineRuns(content: string, text: string, user?: string): boolean {
  if (text === "") return false;
  for (let at = content.indexOf(text); at !== -1; at = content.indexOf(text, at + text.length)) {
    const start = content.lastIndexOf("\n", at) + 1;
    const stop = content.indexOf("\n", at);
    const line = content.slice(start, stop === -1 ? content.length : stop).trim();
    // @reboot : lancé une fois au démarrage de la machine, jamais pendant la partie.
    if (line === "" || line.startsWith("#") || line.startsWith("@reboot") || /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) continue;
    const f = line.split(/\s+/);
    const schedule = line.startsWith("@") ? 1 : 5;
    if (user !== undefined && f[schedule] !== user) continue;
    if (f.slice(schedule + (user !== undefined ? 1 : 0)).join(" ").includes(text)) return true;
  }
  return false;
}

/**
 * Crontabs qui lancent une commande contenant `text` pour l'utilisateur `user` : sa crontab
 * (/var/spool/cron/crontabs/<user>), /etc/crontab et /etc/cron.d/* (lignes à son nom). Même règle pour la
 * relance des processus (`respawn`) et pour les missions qui la jugent.
 */
export function cronRelaunchSources(host: Host, text: string, user: string, read: (path: string) => string | null = (path) => readText(host, path)): string[] {
  const sources: string[] = [];
  const own = `${CRONTABS_DIR}/${user}`;
  const ownText = read(own);
  if (ownText !== null && cronLineRuns(ownText, text)) sources.push(own);
  let entries: string[] = [];
  try {
    entries = host.vfs.list("/etc/cron.d");
  } catch {
    entries = [];
  }
  for (const path of ["/etc/crontab", ...entries.map((name) => `/etc/cron.d/${name}`)]) {
    const content = read(path);
    if (content !== null && cronLineRuns(content, text, user)) sources.push(path);
  }
  return sources;
}

/** Une tâche de cron lance encore ce processus (condition `respawn: { cron }`), et le démon cron tourne. */
function cronAllows(host: Host, p: Proc, read: (path: string) => string | null): boolean {
  // Relancé par cron : rien ne revient pendant que le démon cron est arrêté (`systemctl stop cron`).
  if (host.system?.units.cron !== undefined && host.system.units.cron.state !== "active") return false;
  if (p.respawn === undefined || p.respawn === true) return true;
  return cronRelaunchSources(host, p.respawn.cron, p.user, read).length > 0;
}

/** Ajoute un processus (nouveau numéro) ; `null` quand la table est pleine (`MAX_PROCS`). */
export function addProc(host: Host, p: Omit<Proc, "pid">): Proc | null {
  const system = host.system!;
  const table = host.processes!;
  if (table.length >= MAX_PROCS) return null;
  const proc: Proc = { ...p, pid: system.nextPid++ };
  table.push(proc);
  return proc;
}

/** Numéros réservés sans processus durable (`ps` et les autres maillons de son tube). */
export function reservePids(host: Host, n: number): number {
  const system = host.system!;
  const first = system.nextPid;
  system.nextPid += n;
  return first;
}

/** Les processus `pids` se terminent (sortie normale : session fermée, programme fini). */
export function removeProcs(host: Host, pids: number[]): void {
  if (!host.processes || pids.length === 0) return;
  const gone = new Set(pids);
  host.processes = host.processes.filter((p) => !gone.has(p.pid));
  for (const p of host.processes) if (gone.has(p.ppid)) p.ppid = 1;
}

/** Terminal libre `pts/N` (le plus petit numéro inutilisé). */
export function freePts(host: Host): string {
  const used = new Set((host.processes ?? []).map((p) => p.tty));
  let n = 0;
  while (used.has(`pts/${n}`)) n++;
  return `pts/${n}`;
}

/** Main PID d'un service (sshd en écoute…), pour rattacher les sessions. */
export function unitMainPid(host: Host, unit: string): number | undefined {
  const rt = host.system?.units[unit];
  return rt?.state === "active" ? rt.mainPid : undefined;
}

// ———————————————————————————————————————— signaux envoyés

export type SignalOutcome =
  | { kind: "none" }
  | { kind: "eperm"; proc: Proc }
  | {
      kind: "ok";
      proc: Proc;
      effect: "probe" | "ignored" | "stopped" | "continued" | "reloaded" | "pending" | "killed";
      /** Signal qui a produit l'effet (le TERM en attente quand CONT le délivre). */
      signal: number;
      /** Unité arrêtée (processus principal tué) : nouvel état, relancée ou non par systemd. */
      unit?: { name: string; state: UnitRuntime["state"]; restarted: boolean };
    };

/** Droit d'envoyer un signal : root, ou le même utilisateur. */
export function canSignal(cred: Cred, p: Proc): boolean {
  return cred.uid === 0 || p.user === cred.user;
}

/**
 * Envoie `sig` au processus `pid` de la machine (0 : vérifie seulement qu'il existe et qu'il peut être
 * atteint). init et les threads du noyau ignorent tout ; un shell interactif ignore `SIGTERM`, `SIGINT`,
 * `SIGQUIT` et les arrêts du clavier ; le processus principal d'un service recharge sa configuration
 * sur `SIGHUP`. Tuer le processus principal d'un service arrête l'unité (tous ses processus), que
 * systemd relance selon sa politique (`Restart=`).
 */
export function sendSignal(host: Host, pid: number, sig: number, cred: Cred, now: number): SignalOutcome {
  const table = procTable(host, now);
  const proc = table.find((p) => p.pid === pid);
  if (!proc) return { kind: "none" };
  if (!canSignal(cred, proc)) return { kind: "eperm", proc };
  if (sig === 0) return { kind: "ok", proc, effect: "probe", signal: 0 };
  const main = proc.service !== undefined && host.system!.units[proc.service]?.mainPid === proc.pid;
  let action: "ign" | "stop" | "cont" | "term" | "reload" = defaultAction(sig);
  if (proc.kernel || proc.pid === 1) action = "ign";
  else if (sig === 9) action = "term";
  else if (sig === 19) action = "stop";
  else if (isInteractiveShell(proc) && [2, 3, 15, 20, 21, 22].includes(sig)) action = "ign";
  else if (main && sig === 1) action = "reload";
  switch (action) {
    case "ign":
      return { kind: "ok", proc, effect: "ignored", signal: sig };
    case "reload":
      return { kind: "ok", proc, effect: "reloaded", signal: sig };
    case "stop":
      proc.stopped = true;
      return { kind: "ok", proc, effect: "stopped", signal: sig };
    case "cont": {
      const pending = proc.pending;
      proc.stopped = false;
      delete proc.pending;
      if (pending === undefined) return { kind: "ok", proc, effect: "continued", signal: sig };
      return terminate(host, proc, pending, now);
    }
    case "term":
      if (proc.stopped && sig !== 9) {
        proc.pending = sig;
        return { kind: "ok", proc, effect: "pending", signal: sig };
      }
      return terminate(host, proc, sig, now);
  }
}

function terminate(host: Host, proc: Proc, sig: number, now: number): SignalOutcome {
  const system = host.system!;
  removeProcs(host, [proc.pid]);
  if (proc.respawn !== undefined) system.respawns.push({ proc: { ...proc }, at: now });
  const unitName = proc.service;
  const rt = unitName !== undefined ? system.units[unitName] : undefined;
  if (unitName !== undefined && rt?.state === "active" && rt.mainPid !== proc.pid && proc.ppid === rt.mainPid && (unitsOf(host).get(unitName)?.procs.length ?? 0) > 1) {
    // Ouvrier d'apache2/nginx : le maître en relance un au pas d'horloge suivant.
    const { respawn: _r, stopped: _s, pending: _p, ...worker } = proc;
    void _r;
    void _s;
    void _p;
    system.respawns.push({ proc: worker, at: now, worker: true });
  }
  if (unitName === undefined || !rt || rt.mainPid !== proc.pid || rt.state !== "active") return { kind: "ok", proc, effect: "killed", signal: sig };
  // Le processus principal meurt : systemd arrête l'unité (le reste de son groupe de contrôle).
  clearUnit(host, unitName);
  const clean = CLEAN_SIGNALS.has(sig);
  const name = signalName(sig) ?? String(sig);
  system.units[unitName] = { ...rt, state: clean ? "inactive" : "failed", since: now, exit: `code=killed, signal=${name}` };
  const policy = unitsOf(host).get(unitName)?.restart ?? "no";
  const restart = policy === "always" || (!clean && (policy === "on-failure" || policy === "on-abort"));
  if (restart) startUnit(host, unitName, now);
  return { kind: "ok", proc, effect: "killed", signal: sig, unit: { name: unitName, state: system.units[unitName].state, restarted: restart } };
}

/** Retire tous les processus de l'unité. */
function clearUnit(host: Host, unit: string): void {
  removeProcs(
    host,
    host.processes!.filter((p) => p.service === unit).map((p) => p.pid),
  );
}

// ———————————————————————————————————————— systemctl

/** État d'une unité (`undefined` si elle n'existe pas). */
export function unitState(host: Host, unit: string, now: number): UnitRuntime | undefined {
  procTable(host, now);
  if (!unitsOf(host).has(unit)) return undefined;
  // Service ajouté au monde après la préparation : actif, sans processus connu.
  return (host.system!.units[unit] ??= { state: "active", since: now, activeSince: now });
}

/** Démarre l'unité : nouveaux processus (principal en premier). Faux si la table est pleine. */
export function startUnit(host: Host, unit: string, now: number): boolean {
  const system = host.system!;
  const spec = unitsOf(host).get(unit);
  if (!spec) return false;
  const start = new Date(now);
  const templates = system.templates[unit];
  let main: Proc | null = null;
  let prePid: number | undefined;
  if (templates) {
    const tmain = mainOfTemplates(templates);
    const ordered = [tmain, ...templates.filter((t) => t !== tmain)];
    for (const t of ordered) {
      const { pid: _pid, stopped: _s, pending: _p, ...base } = t;
      void _pid;
      void _s;
      void _p;
      const p = addProc(host, { ...base, ppid: t === tmain ? 1 : t.ppid === tmain.pid && main ? main.pid : 1, startedAt: start, service: unit });
      if (!p) break;
      if (t === tmain) main = p;
    }
  } else {
    // `ExecStartPre` tourne (et se termine) avant le processus principal : son numéro est réservé.
    if (spec.pre) prePid = reservePids(host, 1);
    for (const ps of spec.procs) {
      const p = addProc(host, { ...fromSpec(ps, 0, main ? main.pid : 1, start, unit) });
      if (!p) break;
      main ??= p;
    }
  }
  if (!main) {
    system.units[unit] = { ...system.units[unit], state: "failed", since: now, exit: "code=exited, status=1/FAILURE" };
    return false;
  }
  system.units[unit] = { state: "active", since: now, activeSince: now, mainPid: main.pid, ...(prePid !== undefined ? { prePid } : {}) };
  return true;
}

/** Arrête l'unité (`SIGTERM` à tous ses processus, fin propre). */
export function stopUnit(host: Host, unit: string, now: number): void {
  const system = host.system!;
  const rt = system.units[unit];
  clearUnit(host, unit);
  system.units[unit] = { ...rt, state: "inactive", since: now, exit: "code=exited, status=0/SUCCESS" };
}

/** Le service répond (unité active, ou machine pas encore préparée). */
export function isListening(host: Host, service: Pick<Service, "name" | "version">): boolean {
  const rt = host.system?.units[unitOfService(service)];
  if (rt === undefined) return true;
  if (rt.state !== "active") return false;
  // Processus principal arrêté (`kill -STOP`) : plus aucune connexion n'est servie jusqu'à `CONT`.
  return host.processes?.find((p) => p.pid === rt.mainPid)?.stopped !== true;
}

/** Services de la machine qui répondent (`nmap`, `nc`, `connect`). */
export function listeningServices(host: Host): Service[] {
  return host.system ? host.services.filter((s) => isListening(host, s)) : host.services;
}

// ———————————————————————————————————————— sessions et réseau

/**
 * Sessions de connexion de la machine (`who`, `w`, `uptime`) : shells interactifs dont le parent n'est
 * pas sur le même terminal (le shell de connexion de chaque terminal).
 */
export function loginSessions(host: Host, now: number): { user: string; tty: string; from: string; login: Date; pid: number }[] {
  const table = procTable(host, now);
  const byPid = new Map(table.map((p) => [p.pid, p]));
  return table
    .filter((p) => isInteractiveShell(p) && byPid.get(p.ppid)?.tty !== p.tty)
    .map((p) => ({ user: p.user, tty: p.tty!, from: p.from ?? "", login: p.startedAt, pid: p.pid }))
    .sort((a, b) => a.login.getTime() - b.login.getTime() || a.pid - b.pid);
}

/** Enregistre une connexion (`last`) ; renvoie l'enregistrement pour noter la déconnexion. */
export function recordLogin(host: Host, rec: LoginRecord): LoginRecord {
  host.system?.logins.push(rec);
  return rec;
}

/** Interface réseau de la machine (`eth0`, /24) ; la passerelle est en `.1`. */
export interface Iface {
  name: string;
  ip: string;
  prefix: number;
  network: string;
  broadcast: string;
  gateway: string;
  mac: string;
  /** Adresse IPv6 de lien local (EUI-64), sans préfixe. */
  linkLocal: string;
  rx: { packets: number; bytes: number };
  tx: { packets: number; bytes: number };
}

export function ifaceOf(host: Host): Iface {
  const o = host.ip.split(".").map(Number);
  const h = hash(host.ip);
  const b = [(h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff];
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  const mac = `08:00:27:${b.map(hex).join(":")}`;
  const linkLocal = `fe80::a00:27ff:fe${hex(b[0])}:${(b[1] * 256 + b[2]).toString(16)}`;
  const packets = 2000 + (h % 50000);
  return {
    name: "eth0",
    ip: host.ip,
    prefix: 24,
    network: `${o[0]}.${o[1]}.${o[2]}.0`,
    broadcast: `${o[0]}.${o[1]}.${o[2]}.255`,
    gateway: `${o[0]}.${o[1]}.${o[2]}.1`,
    mac,
    linkLocal,
    rx: { packets, bytes: packets * 612 + (h % 997) },
    tx: { packets: Math.floor(packets * 0.7), bytes: Math.floor(packets * 0.7) * 143 + (h % 991) },
  };
}

// ———————————————————————————————————————— cron

export const CRONTABS_DIR = "/var/spool/cron/crontabs";
/** Groupe `crontab` (Debian) : propriétaire du dossier des crontabs. */
export const CRONTAB_GID = 101;

/** Écrit les crontabs déclarées (`Host.cron`) : 0600, au nom de leur utilisateur. */
export function writeCrontabs(host: Host, uidOf: (user: string) => number | undefined): void {
  if (!host.cron) return;
  const vfs = host.vfs;
  ensureCrontabsDir(host);
  for (const [user, content] of Object.entries(host.cron)) {
    const path = `${CRONTABS_DIR}/${user}`;
    if (vfs.lstat(path) !== null) continue;
    vfs.write(path, content);
    vfs.setAttrs(path, { owner: uidOf(user) ?? 0, group: CRONTAB_GID, mode: 0o600 });
  }
}

/** `/var/spool/cron/crontabs` (1730 root:crontab), comme Debian. */
export function ensureCrontabsDir(host: Host): void {
  const vfs = host.vfs;
  if (vfs.lstat(CRONTABS_DIR) !== null) return;
  vfs.mkdirp(CRONTABS_DIR);
  vfs.setAttrs(CRONTABS_DIR, { group: CRONTAB_GID, mode: 0o1730 });
}
