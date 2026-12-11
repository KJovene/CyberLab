import { comm, ifaceOf, listeningServices, procTable, unitOfService, unitsOf, type Iface } from "../world/processes";
import type { Host, Proc } from "../world/types";
import { unsupportedOption } from "./fs";
import { spendWork } from "./limits";
import { TEXT_BYTES_PER_WORK, TextOutput } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Réseau local d'une machine, dérivé du monde : interfaces (`lo` et `eth0` avec l'adresse de la machine,
 * /24, passerelle en `.1`), sockets d'écoute des services actifs (`Host.services`, unités de
 * `processes.ts`) et connexions ssh établies du joueur. `ss` (iproute2 6.1), `netstat` et `ifconfig`
 * (net-tools 2.10), `ip` (iproute2). Comme le vrai `ss -p`/`netstat -p`, un utilisateur ordinaire ne voit
 * que ses propres processus.
 */

const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });

/** Noms de `/etc/services` affichés sans `-n`. */
const PORT_NAMES: Record<number, string> = { 21: "ftp", 22: "ssh", 25: "smtp", 53: "domain", 80: "http", 443: "https", 3306: "mysql", 5432: "postgresql", 8080: "http-alt" };

interface Sock {
  v6: boolean;
  state: "LISTEN" | "ESTAB";
  sendq: number;
  /** Adresse telle qu'iproute2 l'écrit (`0.0.0.0`, `[::]`, `*`, `10.10.0.10`). */
  local: string;
  lport: number;
  peer: string;
  pport: number | "*";
  procs: { proc: Proc; fd: number }[];
}

/** Sockets TCP de la machine : écoutes des services actifs, puis connexions établies ; IPv4 d'abord. */
function sockets(ctx: CommandContext): Sock[] {
  const host = ctx.host;
  const table = procTable(host, ctx.world.clock().getTime(), (chars) => void spendWork(ctx, Math.floor(chars / TEXT_BYTES_PER_WORK)));
  const units = unitsOf(host);
  const listen: Sock[] = [];
  for (const s of [...listeningServices(host)].sort((a, b) => a.port - b.port)) {
    const unit = unitOfService(s);
    const spec = units.get(unit);
    const members = table.filter((p) => p.service === unit).sort((a, b) => b.pid - a.pid);
    for (const l of spec?.listen ?? []) {
      const peer = l.addr === "*" ? "*" : l.addr;
      listen.push({ v6: l.addr !== "0.0.0.0", state: "LISTEN", sendq: l.backlog, local: l.addr, lport: s.port, peer, pport: "*", procs: members.map((proc) => ({ proc, fd: l.fd })) });
    }
  }
  const estab: Sock[] = table
    .filter((p) => p.sock !== undefined)
    .map((p) => ({
      v6: false,
      state: "ESTAB" as const,
      sendq: 0,
      local: p.sock!.local,
      lport: p.sock!.lport,
      peer: p.sock!.remote,
      pport: p.sock!.rport,
      procs: [{ proc: p, fd: p.user === "root" ? 4 : 3 }],
    }));
  const order = (v6: boolean) => [...listen.filter((x) => x.v6 === v6), ...estab.filter((x) => x.v6 === v6)];
  return [...order(false), ...order(true)];
}

/** Options communes de `ss` et `netstat` : `-t -u -l -a -n -p`. */
function parseNetOptions(tool: string, args: string[]): { tcp: boolean; udp: boolean; listening: boolean; all: boolean; numeric: boolean; procs: boolean } | CommandResult {
  const o = { tcp: false, udp: false, listening: false, all: false, numeric: false, procs: false };
  const long: Record<string, keyof typeof o> = { "--tcp": "tcp", "--udp": "udp", "--listening": "listening", "--all": "all", "--numeric": "numeric", "--processes": "procs", "--programs": "procs" };
  for (const a of args) {
    if (a.startsWith("--")) {
      if (!long[a]) return unsupportedOption(tool, a);
      o[long[a]] = true;
    } else if (a.startsWith("-") && a.length > 1) {
      for (const c of a.slice(1)) {
        const key = ({ t: "tcp", u: "udp", l: "listening", a: "all", n: "numeric", p: "procs" } as const)[c as "t"];
        if (!key) return unsupportedOption(tool, `-${c}`);
        o[key] = true;
      }
    } else return unsupportedOption(tool, a);
  }
  if (!o.tcp && !o.udp) {
    return fail(`(CyberLab) ${tool} sans -t ni -u (sockets Unix, toutes les familles) n'est pas simulé : précise -t (TCP) et/ou -u (UDP), par exemple « ${tool} -tlnp ».`);
  }
  return o;
}

const wantState = (o: { listening: boolean; all: boolean }, s: Sock) => o.all || (o.listening ? s.state === "LISTEN" : s.state !== "LISTEN");
const portName = (port: number | "*", numeric: boolean) => (port === "*" ? "*" : numeric ? String(port) : (PORT_NAMES[port] ?? String(port)));

// ———————————————————————————————————————— ss

const SCREEN_WIDTH = 80;

interface SsColumn {
  align: "l" | "r";
  header: string;
  ldelim: string;
  width: number;
}

/** Mise en colonnes d'iproute2 (`render_calc_width`) : largeurs mesurées, espace restant réparti sur 80 colonnes. */
function ssRender(columns: SsColumn[], rows: string[][]): string {
  const all = [columns.map((c) => c.header), ...rows];
  let first = true;
  columns.forEach((c, i) => {
    const max = Math.max(...all.map((r) => r[i].length));
    c.width = Math.min(!first && max ? max + c.ldelim.length : max, SCREEN_WIDTH);
    if (c.width) first = false;
  });
  let len = 0;
  let linecols = 0;
  let eol = -1;
  for (let c = 0; c < columns.length; c++) {
    if (!columns[c].width) continue;
    linecols++;
    len += columns[c].width;
    const last = !columns.slice(c + 1).some((x) => x.width);
    if (!last && len < SCREEN_WIDTH) continue;
    if (len !== SCREEN_WIDTH) {
      if (len > SCREEN_WIDTH) {
        len -= columns[c].width;
        c--;
        linecols--;
      }
      const pad = SCREEN_WIDTH - len;
      const spacing = linecols > 0 ? Math.floor(pad / linecols) : 0;
      let rem = linecols > 0 ? pad % linecols : 0;
      for (let t = c; t > eol; t--) {
        if (!columns[t].width) continue;
        columns[t].width += spacing;
        if (rem) {
          columns[t].width++;
          rem--;
        }
      }
    }
    eol = c;
    len = 0;
    linecols = 0;
  }
  return all
    .map((tokens) => {
      let out = "";
      tokens.forEach((tok, i) => {
        const c = columns[i];
        let printed = 0;
        if (i > 0) {
          out += c.ldelim;
          printed = c.ldelim.length;
        }
        if (c.align === "r" && c.width) {
          const s = c.width - tok.length - printed;
          if (s > 0) {
            out += " ".repeat(s);
            printed += s;
          }
        }
        out += tok;
        printed += tok.length;
        if (c.align === "l" && c.width && c.width - printed > 0) out += " ".repeat(c.width - printed);
      });
      return `${out}\n`;
    })
    .join("");
}

const ss: Command = {
  name: "ss",
  summary: "Liste les connexions et les ports en écoute (ss -tlnp).",
  manual: {
    synopsis: ["ss -t|-u [-l] [-a] [-n] [-p]"],
    description: [
      "ss montre quels ports la machine écoute (ses services) et quelles connexions sont ouvertes. C'est la vue de l'intérieur ; nmap donne la vue de l'extérieur.",
    ],
    options: [
      ["-t", "TCP (aussi --tcp) ; -u : UDP (aussi --udp)."],
      ["-l", "seulement les ports en écoute, LISTEN (aussi --listening)."],
      ["-a", "écoutes et connexions établies (aussi --all)."],
      ["-n", "numéros de port (22) au lieu des noms (ssh ; aussi --numeric)."],
      ["-p", "processus de chaque socket, ceux des autres utilisateurs pour root seulement (aussi --processes)."],
    ],
    notSimulated: "les sockets Unix (ss sans -t ni -u), les filtres (state, dport…), -s, -e, -i.",
    examples: [
      ["ss -tlnp", "les ports TCP en écoute, en chiffres, avec leurs processus."],
      ["sudo ss -tlnp", "idem, avec les processus de tous les utilisateurs."],
      ["ss -tn", "les connexions TCP établies."],
    ],
    seeAlso: ["netstat", "nmap", "ps"],
  },
  run(ctx) {
    const o = parseNetOptions("ss", ctx.argv.slice(1));
    if ("exitCode" in o) return o;
    const cred = ctx.session.cred;
    const both = o.tcp && o.udp;
    const socks = o.tcp ? sockets(ctx).filter((s) => wantState(o, s)) : [];
    const columns: SsColumn[] = [
      ...(both ? [{ align: "l" as const, header: "Netid", ldelim: "", width: 0 }] : []),
      { align: "l", header: "State", ldelim: " ", width: 0 },
      { align: "l", header: "Recv-Q", ldelim: " ", width: 0 },
      { align: "l", header: "Send-Q", ldelim: " ", width: 0 },
      { align: "r", header: "Local Address:", ldelim: " ", width: 0 },
      { align: "l", header: "Port", ldelim: "", width: 0 },
      { align: "r", header: "Peer Address:", ldelim: " ", width: 0 },
      { align: "l", header: "Port", ldelim: "", width: 0 },
      { align: "l", header: "Process", ldelim: "", width: 0 },
    ];
    const rows = socks.map((s) => {
      const visible = o.procs ? s.procs.filter((x) => cred.uid === 0 || x.proc.user === cred.user) : [];
      const users = visible.length > 0 ? `users:(${visible.map((x) => `("${comm(x.proc)}",pid=${x.proc.pid},fd=${x.fd})`).join(",")})` : "";
      return [
        ...(both ? ["tcp"] : []),
        s.state,
        "0",
        String(s.sendq),
        `${s.local}:`,
        portName(s.lport, o.numeric),
        `${s.peer}:`,
        portName(s.pport, o.numeric),
        users,
      ];
    });
    const out = new TextOutput(ctx, "ss");
    out.add(ssRender(columns, rows));
    return out.result([]);
  },
};

// ———————————————————————————————————————— netstat

/** Nom du programme de `netstat -p` : `pid/nom`, 19 caractères au plus (nom de base si le titre commence par /). */
function progName(p: Proc): string {
  const first = p.command.split(" ")[0];
  const name = p.command.startsWith("/") ? first.slice(first.lastIndexOf("/") + 1) : p.command;
  return `${p.pid}/${name}`.slice(0, 19);
}

const netstat: Command = {
  name: "netstat",
  summary: "Liste les connexions et les ports en écoute (ancien outil, comme ss).",
  manual: {
    synopsis: ["netstat -t|-u [-l] [-a] [-n] [-p]"],
    description: [
      "netstat, outil plus ancien que ss et encore très répandu, montre les ports en écoute et les connexions.",
    ],
    options: [
      ["-t", "TCP (aussi --tcp) ; -u : UDP (aussi --udp)."],
      ["-l", "seulement les ports en écoute (aussi --listening)."],
      ["-a", "écoutes et connexions établies (aussi --all)."],
      ["-n", "adresses et ports en chiffres (aussi --numeric)."],
      ["-p", "PID et nom du programme, ceux des autres utilisateurs pour root seulement (aussi --programs)."],
    ],
    notSimulated: "les sockets Unix (netstat sans -t ni -u), -r, -i, -s.",
    examples: [
      ["netstat -tln", "les ports TCP en écoute."],
      ["sudo netstat -tlnp", "idem, avec les programmes."],
    ],
    seeAlso: ["ss", "nmap"],
  },
  run(ctx) {
    const o = parseNetOptions("netstat", ctx.argv.slice(1));
    if ("exitCode" in o) return o;
    const cred = ctx.session.cred;
    const socks = o.tcp ? sockets(ctx).filter((s) => wantState(o, s)) : [];
    const title = o.all ? "(servers and established)" : o.listening ? "(only servers)" : "(w/o servers)";
    const out = new TextOutput(ctx, "netstat");
    out.add(`Active Internet connections ${title}\n`);
    out.add(`Proto Recv-Q Send-Q Local Address           Foreign Address         State      ${o.procs ? ` ${"PID/Program name".padEnd(20)}` : ""}\n`);
    const addr = (a: string, port: number | "*", v6: boolean) => {
      const host = v6 ? (a === "*" || a === "[::]" ? "::" : a) : a;
      return `${host}:${portName(port, o.numeric)}`;
    };
    for (const s of socks) {
      const proto = s.v6 ? "tcp6" : "tcp";
      const local = addr(s.local, s.lport, s.v6);
      const remote = addr(s.peer, s.pport, s.v6);
      let line = `${proto.padEnd(4)}  ${"0".padStart(6)} ${"0".padStart(6)} ${local.padEnd(23)} ${remote.padEnd(23)} ${(s.state === "ESTAB" ? "ESTABLISHED" : s.state).padEnd(11)}`;
      if (o.procs) {
        const owner = s.procs.map((x) => x.proc).sort((a, b) => a.pid - b.pid)[0];
        const visible = owner !== undefined && (cred.uid === 0 || owner.user === cred.user);
        line += ` ${(visible ? progName(owner) : "-").padEnd(20)}`;
      }
      out.add(`${line}\n`);
    }
    // Comme net-tools : un utilisateur ordinaire ne peut pas lire les processus des autres (root en a toujours).
    const note = o.procs && cred.uid !== 0 ? ["(Not all processes could be identified, non-owned process info\n will not be shown, you would have to be root to see it all.)"] : [];
    return out.result(note, 0);
  },
};

// ———————————————————————————————————————— ip, ifconfig

/** Blocs de `ip addr` pour `lo` puis `eth0`. */
function ipAddr(i: Iface, family: "4" | "6" | null, only: string | null, link: boolean): string {
  const blocks: string[] = [];
  const lo = [
    `1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN ${link ? "mode DEFAULT " : ""}group default qlen 1000`,
    ...(family === null ? ["    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00"] : []),
    ...(link || family === "6" ? [] : ["    inet 127.0.0.1/8 scope host lo", "       valid_lft forever preferred_lft forever"]),
    ...(link || family === "4" ? [] : ["    inet6 ::1/128 scope host ", "       valid_lft forever preferred_lft forever"]),
  ];
  const eth = [
    `2: ${i.name}: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP ${link ? "mode DEFAULT " : ""}group default qlen 1000`,
    ...(family === null ? [`    link/ether ${i.mac} brd ff:ff:ff:ff:ff:ff`] : []),
    ...(link || family === "6" ? [] : [`    inet ${i.ip}/${i.prefix} brd ${i.broadcast} scope global ${i.name}`, "       valid_lft forever preferred_lft forever"]),
    ...(link || family === "4" ? [] : [`    inet6 ${i.linkLocal}/64 scope link `, "       valid_lft forever preferred_lft forever"]),
  ];
  if (only === null || only === "lo") blocks.push(lo.join("\n"));
  if (only === null || only === i.name) blocks.push(eth.join("\n"));
  return `${blocks.join("\n")}\n`;
}

const OBJECTS: [RegExp, "addr" | "route" | "link"][] = [
  [/^a(d(d(r(e(s(s)?)?)?)?)?)?$/, "addr"],
  [/^r(o(u(t(e)?)?)?)?$/, "route"],
  [/^l(i(n(k)?)?)?$/, "link"],
];

const ip: Command = {
  name: "ip",
  summary: "Affiche les adresses (ip a), les interfaces (ip link) et les routes (ip r) de la machine.",
  manual: {
    synopsis: ["ip [-4|-6] [-br] addr|link|route [show [dev] interface]"],
    description: [
      "ip montre l'adresse IP de la machine et son réseau (ip a), ses interfaces (ip link) et ses routes, dont la passerelle par défaut (ip r). Les objets s'abrègent : a pour addr, l pour link, r pour route.",
    ],
    options: [
      ["-4", "seulement IPv4 ; -6 : seulement IPv6."],
      ["-br", "une ligne par interface (aussi -brief)."],
      ["-c", "couleurs : accepté, sans effet (aussi -color)."],
    ],
    notSimulated: "modifier la configuration (add, del, set), ip neigh, ip netns, ip -s.",
    examples: [
      ["ip a", "les adresses de toutes les interfaces (lo, eth0)."],
      ["ip -br a", "une ligne par interface."],
      ["ip r", "le réseau local et la passerelle par défaut."],
    ],
    seeAlso: ["ifconfig", "hostname", "ss"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1);
    let family: "4" | "6" | null = null;
    let brief = false;
    while (args[0]?.startsWith("-")) {
      const a = args.shift()!;
      if (a === "-4" || a === "-6") family = a[1] as "4" | "6";
      else if (a === "-br" || a === "-brief") brief = true;
      else if (a === "-c" || a === "-color" || a === "--color") continue;
      else return unsupportedOption("ip", a);
    }
    if (args.length === 0) {
      return fail(
        "Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\n       ip [ -force ] -batch filename\nwhere  OBJECT := { address | link | route | ... }\n       OPTIONS := { -4 | -6 | -br[ief] | ... }",
        255,
      );
    }
    const object = OBJECTS.find(([re]) => re.test(args[0]))?.[1];
    if (!object) return fail(`(CyberLab) « ip ${args[0]} » n'est pas simulé : ip a (adresses), ip link (interfaces), ip r (routes).`);
    const rest = args.slice(1);
    const verb = rest[0];
    if (verb !== undefined && !["show", "sh", "s", "list", "lst", "ls", "dev"].includes(verb) && !(object !== "route" && rest.length === 1 && /^(lo|eth\d+)$/.test(verb))) {
      if (["add", "del", "delete", "change", "replace", "flush", "set", "a", "d", "append"].includes(verb) && ctx.session.cred.uid !== 0) {
        return fail("RTNETLINK answers: Operation not permitted", 2);
      }
      return fail(`(CyberLab) « ip ${args[0]} ${verb} » n'est pas simulé : seul l'affichage (show) l'est.`);
    }
    const i = ifaceOf(ctx.host);
    if (object === "route") {
      if (family === "6") return { stdout: "", exitCode: 0 };
      return { stdout: `default via ${i.gateway} dev ${i.name} \n${i.network}/${i.prefix} dev ${i.name} proto kernel scope link src ${i.ip} \n`, exitCode: 0 };
    }
    const words = rest.filter((w) => !["show", "sh", "s", "list", "lst", "ls", "dev"].includes(w));
    const only = words[0] ?? null;
    if (only !== null && only !== "lo" && only !== i.name) return fail(`Device "${only}" does not exist.`);
    if (brief) {
      const rows: string[] = [];
      if (only === null || only === "lo") {
        const addrs = object === "link" ? "00:00:00:00:00:00 <LOOPBACK,UP,LOWER_UP> " : `${family !== "6" ? "127.0.0.1/8 " : ""}${family !== "4" ? "::1/128 " : ""}`;
        rows.push(`${"lo".padEnd(16)} ${"UNKNOWN".padEnd(14)} ${addrs}`);
      }
      if (only === null || only === i.name) {
        const addrs = object === "link" ? `${i.mac} <BROADCAST,MULTICAST,UP,LOWER_UP> ` : `${family !== "6" ? `${i.ip}/${i.prefix} ` : ""}${family !== "4" ? `${i.linkLocal}/64 ` : ""}`;
        rows.push(`${i.name.padEnd(16)} ${"UP".padEnd(14)} ${addrs}`);
      }
      return { stdout: `${rows.join("\n")}\n`, exitCode: 0 };
    }
    return { stdout: ipAddr(i, object === "link" ? null : family, only, object === "link"), exitCode: 0 };
  },
};

/** Octets à la façon de net-tools (`567.8 KB`, base 1000). */
function scaled(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let frac = 0;
  let u = 0;
  while (v >= 1000 && u < units.length - 1) {
    frac = Math.floor((v % 1000) / 100);
    v = Math.floor(v / 1000);
    u++;
  }
  return `${v}.${frac} ${units[u]}`;
}

function ifconfigBlock(i: Iface | null, host: Host): string {
  if (i === null) {
    const n = 64 + (host.ip.length % 7) * 4;
    return [
      "lo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536",
      "        inet 127.0.0.1  netmask 255.0.0.0",
      "        inet6 ::1  prefixlen 128  scopeid 0x10<host>",
      "        loop  txqueuelen 1000  (Local Loopback)",
      `        RX packets ${n}  bytes ${n * 80} (${scaled(n * 80)})`,
      "        RX errors 0  dropped 0  overruns 0  frame 0",
      `        TX packets ${n}  bytes ${n * 80} (${scaled(n * 80)})`,
      "        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0",
      "",
      "",
    ].join("\n");
  }
  return [
    `${i.name}: flags=4163<UP,BROADCAST,RUNNING,MULTICAST>  mtu 1500`,
    `        inet ${i.ip}  netmask 255.255.255.0  broadcast ${i.broadcast}`,
    `        inet6 ${i.linkLocal}  prefixlen 64  scopeid 0x20<link>`,
    `        ether ${i.mac}  txqueuelen 1000  (Ethernet)`,
    `        RX packets ${i.rx.packets}  bytes ${i.rx.bytes} (${scaled(i.rx.bytes)})`,
    "        RX errors 0  dropped 0  overruns 0  frame 0",
    `        TX packets ${i.tx.packets}  bytes ${i.tx.bytes} (${scaled(i.tx.bytes)})`,
    "        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0",
    "",
    "",
  ].join("\n");
}

const ifconfig: Command = {
  name: "ifconfig",
  summary: "Affiche les interfaces réseau et leurs adresses (ancien outil, comme ip a).",
  manual: {
    synopsis: ["ifconfig [-a] [interface]"],
    description: [
      "ifconfig, outil plus ancien que ip, montre pour chaque interface son adresse IP (inet), son masque, son adresse matérielle (ether) et ses compteurs de paquets.",
    ],
    options: [["-a", "toutes les interfaces, même inactives."]],
    notSimulated: "modifier une interface (ifconfig eth0 down, une nouvelle adresse…).",
    examples: [
      ["ifconfig", "toutes les interfaces actives."],
      ["ifconfig eth0", "seulement eth0."],
    ],
    seeAlso: ["ip", "hostname"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1).filter((a) => a !== "-a");
    const bad = args.find((a) => a.startsWith("-"));
    if (bad) return unsupportedOption("ifconfig", bad);
    const i = ifaceOf(ctx.host);
    if (args.length > 1) {
      if (ctx.session.cred.uid !== 0) return fail("SIOCSIFFLAGS: Operation not permitted");
      return fail("(CyberLab) modifier une interface n'est pas simulé.");
    }
    const only = args[0];
    if (only !== undefined && only !== "lo" && only !== i.name) return fail(`${only}: error fetching interface information: Device not found`);
    let stdout = "";
    if (only === undefined || only === i.name) stdout += ifconfigBlock(i, ctx.host);
    if (only === undefined || only === "lo") stdout += ifconfigBlock(null, ctx.host);
    return { stdout, exitCode: 0 };
  },
};

export const sysnetCommands: Command[] = [ss, netstat, ip, ifconfig];
