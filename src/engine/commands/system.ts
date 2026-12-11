import type { ShellSession } from "../shell/session";
import type { ManPage } from "./manpage";
import type { Cred } from "../world/perm";
import {
  canSignal,
  comm,
  CRONTAB_GID,
  CRONTABS_DIR,
  ensureCrontabsDir,
  isInteractiveShell,
  kernelOf,
  loginSessions,
  MEM_TOTAL_KB,
  memOf,
  procTable,
  reservePids,
  sendSignal,
  signalName,
  signalNumber,
  signalText,
  SIGRTMAX,
  startUnit,
  stopUnit,
  unitsOf,
  unitState,
  type UnitSpec,
} from "../world/processes";
import { readText } from "../world/readText";
import type { Host, Proc, UnitRuntime } from "../world/types";
import { credFor, userDb } from "../world/users";
import { VfsError, vfsMessage } from "../world/vfs";
import { fileEvent, unsupportedOption } from "./fs";
import { checkBudget, MAX_FILE_ARGS, spendWork, tooManyArgs, workNotice } from "./limits";
import { SHELL_ONLY } from "./perm";
import { compileGrep, RegexAbort, RegexError, RegexMeter } from "./regex";
import { chargeText, TEXT_BYTES_PER_WORK, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Processus, services et système d'une machine simulée (`world/processes.ts`) : `ps`, `kill`, `pgrep`,
 * `pkill`, `systemctl`, `crontab`, `uptime`, `w`, `who`, `last`, `uname`, `hostname`, `which`, `type`.
 * Sorties de procps-ng 4, systemd 252, util-linux, coreutils et bash 5 (Debian 12), heure UTC de
 * l'horloge du monde. Le réseau local (`ss`, `netstat`, `ip`, `ifconfig`) est dans `sysnet.ts`.
 */

const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });
const nowOf = (ctx: CommandContext) => ctx.world.clock();
/** Table de la machine ; les crontabs lues pour décider des relances dépensent le travail de la ligne. */
const tableOf = (ctx: CommandContext) => procTable(ctx.host, nowOf(ctx).getTime(), (chars) => void spendWork(ctx, Math.floor(chars / TEXT_BYTES_PER_WORK)));
const notSimulated = (text: string): CommandResult => fail(`(CyberLab) ${text}`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const p2 = (n: number) => String(n).padStart(2, "0");
const hhmm = (d: Date) => `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
const hhmmss = (d: Date) => `${hhmm(d)}:${p2(d.getUTCSeconds())}`;
const isoDay = (d: Date) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
/** `Thu Dec 10 13:32` (ctime sans secondes ni année, comme `last`). */
const shortCtime = (d: Date) => `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${hhmm(d)}`;
/** `Thu Dec 10 13:32:00 2026` (ctime). */
const ctime = (d: Date) => `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${hhmmss(d)} ${d.getUTCFullYear()}`;

// ———————————————————————————————————————— champs de procps

/** Mémoire résidente (Kio) : déclarée, ou déduite de `%MEM`. */
const rssOf = (p: Proc) => p.rss ?? (p.kernel ? 0 : Math.round((p.mem / 100) * MEM_TOTAL_KB));
const vszOf = (p: Proc) => p.vsz ?? (p.kernel ? 0 : Math.round(rssOf(p) * 1.8) + 4096);
/** État affiché (`STAT`) : déclaré, sinon `R` (CPU) ou `S` ; `T` quand le processus est arrêté. */
function statOf(p: Proc): string {
  const base = p.stat ?? (p.cpu >= 50 ? "R" : "S");
  return p.stopped ? `T${base.slice(1)}` : base;
}
/** Temps CPU cumulé (s) : `%CPU` × durée de vie. */
const cpuSeconds = (p: Proc, now: Date) => Math.floor((p.cpu * Math.max(0, now.getTime() - p.startedAt.getTime())) / 100_000);
const pcpu = (p: Proc) => (p.cpu >= 100 ? String(Math.floor(p.cpu)) : p.cpu.toFixed(1));
/** `TIME` de `ps aux` : minutes:secondes. */
const timeBsd = (s: number) => `${Math.floor(s / 60)}:${p2(s % 60)}`;
/** `TIME` de `ps -ef` : `[jj-]hh:mm:ss`. */
function timeUnix(s: number): string {
  const days = Math.floor(s / 86400);
  const rest = `${p2(Math.floor((s % 86400) / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`;
  return days > 0 ? `${p2(days)}-${rest}` : rest;
}
/** `START`/`STIME` : heure le jour même, sinon `Dec08`, sinon l'année. */
function stime(start: Date, now: Date): string {
  if (start.getUTCFullYear() !== now.getUTCFullYear()) return String(start.getUTCFullYear());
  if (isoDay(start) !== isoDay(now)) return `${MONTHS[start.getUTCMonth()]}${p2(start.getUTCDate())}`;
  return hhmm(start);
}
/** Nom d'utilisateur en 8 colonnes (`sauvega+` au-delà, comme procps). */
const userCol = (u: string) => (u.length > 8 ? `${u.slice(0, 7)}+` : u.padEnd(8));

// ———————————————————————————————————————— ps

type PsFormat = "default" | "bsd" | "user" | "full";

/** Éléments des listes de `-u`, `-p`, `-C` au plus. */
const MAX_PS_LIST = 4096;

const PS_LIST_ERROR = (what: string) =>
  fail(
    `error: ${what}\n\nUsage:\n ps [options]\n\n Try 'ps --help <simple|list|output|threads|misc|all>'\n  or 'ps --help <s|l|o|t|m|a>'\n for additional help text.\n\nFor more details see ps(1).`,
  );

/** Processus de la commande en cours et des autres maillons de son tube : ils tournent aussi. */
function runningNow(ctx: CommandContext, now: Date): Proc[] {
  const { session } = ctx;
  const pl = ctx.pipeline;
  const n = pl ? pl.count : 1;
  const index = pl ? pl.index : 0;
  const first = reservePids(ctx.host, n);
  const base = { ppid: session.shellPid ?? 1, user: session.cred.user, startedAt: now, cpu: 0, ...(session.tty ? { tty: session.tty } : {}) };
  return Array.from({ length: n }, (_, i) =>
    i === index
      ? { ...base, pid: first + i, command: ctx.argv.join(" "), stat: "R+", vsz: 10360, rss: 3972, mem: memOf(3972) }
      : { ...base, pid: first + i, command: pl!.text(i), stat: "S+", vsz: 6332, rss: 2112, mem: memOf(2112) },
  );
}

const ps: Command = {
  name: "ps",
  summary: "Liste les processus de la machine (ps aux, ps -ef).",
  manual: {
    synopsis: ["ps aux", "ps -ef", "ps [-e] [-f] [-u utilisateur] [-p numéros] [-C nom]"],
    description: [
      "ps liste les programmes qui tournent (processus) : leur numéro (PID), leur propriétaire, leur consommation (%CPU, %MEM), leur terminal et la commande qui les a lancés. Sans option, seulement ceux de ton terminal.",
      "Pour chercher un processus, combine-le avec grep, ou utilise pgrep.",
    ],
    options: [
      ["aux", "tous les processus, avec l'utilisateur, %CPU, %MEM et la commande complète."],
      ["-ef", "tous les processus, avec le numéro du parent (PPID)."],
      ["-e", "tous les processus, format court (aussi -A)."],
      ["-f", "format complet (UID, PPID, heure de lancement)."],
      ["-u nom", "les processus de cet utilisateur."],
      ["-p 1,42", "ces processus-là."],
      ["-C nom", "les processus qui portent ce nom."],
    ],
    notSimulated: "-o (colonnes choisies), --sort, --forest, f, -H, -L.",
    examples: [
      ["ps aux", "tous les processus de la machine."],
      ["ps aux | grep cron", "le démon cron (et la ligne du grep lui-même)."],
      ["ps -ef | grep sshd", "les sessions SSH et leur processus parent."],
      ["ps -u www-data", "ce que fait le compte du serveur web."],
    ],
    seeAlso: ["pgrep", "kill", "top", "systemctl"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1);
    let all = false;
    let full = false;
    let bsdA = false;
    let bsdX = false;
    let bsdU = false;
    const users = new Set<string>();
    const pids = new Set<number>();
    const cmds = new Set<string>();
    let known: Set<string> | null = null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.startsWith("--")) return unsupportedOption("ps", a);
      if (a.startsWith("-")) {
        for (let j = 1; j < a.length; j++) {
          const c = a[j];
          if (c === "e" || c === "A") all = true;
          else if (c === "f") full = true;
          else if (c === "w") continue;
          else if (c === "u" || c === "p" || c === "C") {
            const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
            const what = c === "u" ? "user name" : c === "p" ? "process ID" : "command name";
            if (v === undefined) return PS_LIST_ERROR(`list of ${what}s must follow -${c}`);
            const items = v.split(/[,\s]+/).filter(Boolean);
            if (users.size + pids.size + cmds.size + items.length > MAX_PS_LIST) return fail(`ps: (CyberLab) listes de plus de ${MAX_PS_LIST} éléments non simulées`);
            for (const item of items) {
              if (c === "p") {
                if (!/^\d+$/.test(item)) return PS_LIST_ERROR("process ID list syntax error");
                pids.add(Number(item));
              } else if (c === "u") {
                known ??= new Set(["root", ...userDb(ctx.host).users.map((u) => u.name), ...tableOf(ctx).map((p) => p.user)]);
                if (!known.has(item)) return PS_LIST_ERROR("user name does not exist");
                users.add(item);
              } else cmds.add(item);
            }
            break;
          } else return unsupportedOption("ps", `-${c}`);
        }
      } else {
        for (const c of a) {
          if (c === "a") bsdA = true;
          else if (c === "u") bsdU = true;
          else if (c === "x") bsdX = true;
          else if (c !== "w") return unsupportedOption("ps", c);
        }
      }
    }
    const now = nowOf(ctx);
    const me = ctx.session.cred.user;
    const tty = ctx.session.tty;
    const lists = users.size + pids.size + cmds.size > 0;
    const pick = (p: Proc): boolean => {
      if (all || (bsdA && bsdX)) return true;
      if (lists && (users.has(p.user) || pids.has(p.pid) || cmds.has(comm(p)))) return true;
      if (bsdA && p.tty !== undefined) return true;
      if (bsdX && p.user === me) return true;
      return !lists && !bsdA && !bsdX && tty !== undefined && p.user === me && p.tty === tty;
    };
    const procs = [...tableOf(ctx), ...runningNow(ctx, now)].filter(pick).sort((a, b) => a.pid - b.pid);
    const format: PsFormat = full ? "full" : bsdU ? "user" : bsdA || bsdX ? "bsd" : "default";
    const out = new TextOutput(ctx, "ps");
    // procps affiche les caractères de contrôle d'une ligne de commande comme « ? ».
    const shownArgs = (p: Proc) => p.command.replace(/[\x00-\x1f\x7f]/g, "?");
    const row = (p: Proc): string => {
      const t = p.tty ?? "?";
      const cpu = cpuSeconds(p, now);
      switch (format) {
        case "user":
          return `${userCol(p.user)} ${String(p.pid).padStart(7)} ${pcpu(p).padStart(4)} ${p.mem.toFixed(1).padStart(4)} ${String(vszOf(p)).padStart(6)} ${String(rssOf(p)).padStart(5)} ${t.padEnd(8)} ${statOf(p).padEnd(4)} ${stime(p.startedAt, now).padEnd(5)} ${timeBsd(cpu).padStart(6)} ${shownArgs(p)}`;
        case "full":
          return `${userCol(p.user)} ${String(p.pid).padStart(7)} ${String(p.ppid).padStart(7)} ${String(Math.min(99, Math.floor(p.cpu))).padStart(2)} ${stime(p.startedAt, now).padEnd(5)} ${t.padEnd(8)} ${timeUnix(cpu).padStart(8)} ${shownArgs(p)}`;
        case "bsd":
          return `${String(p.pid).padStart(7)} ${t.padEnd(8)} ${statOf(p).padEnd(4)} ${timeBsd(cpu).padStart(6)} ${shownArgs(p)}`;
        default:
          return `${String(p.pid).padStart(7)} ${t.padEnd(8)} ${timeUnix(cpu).padStart(8)} ${comm(p)}`;
      }
    };
    const header = {
      user: `${"USER".padEnd(8)} ${"PID".padStart(7)} %CPU %MEM ${"VSZ".padStart(6)} ${"RSS".padStart(5)} ${"TTY".padEnd(8)} STAT START ${"TIME".padStart(6)} COMMAND`,
      full: `${"UID".padEnd(8)} ${"PID".padStart(7)} ${"PPID".padStart(7)}  C STIME ${"TTY".padEnd(8)} ${"TIME".padStart(8)} CMD`,
      bsd: `${"PID".padStart(7)} ${"TTY".padEnd(8)} STAT ${"TIME".padStart(6)} COMMAND`,
      default: `${"PID".padStart(7)} ${"TTY".padEnd(8)} ${"TIME".padStart(8)} CMD`,
    }[format];
    out.add(`${header}\n`);
    for (let i = 0; i < procs.length && !out.done; i++) {
      if (i % 64 === 63) checkBudget(ctx);
      out.add(`${row(procs[i])}\n`);
    }
    return out.result([], procs.length === 0 ? 1 : undefined);
  },
};

// ———————————————————————————————————————— kill

const KILL_USAGE = "kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]";

/** Liste de `kill -l` (bash) : cinq par ligne, séparés par des tabulations. */
function signalTable(): string {
  let out = "";
  let column = 0;
  for (let n = 1; n <= SIGRTMAX; n++) {
    const name = signalName(n);
    if (name === null) continue;
    out += `${String(n).padStart(2)}) SIG${name}`;
    if (++column < 5) out += "\t";
    else {
      out += "\n";
      column = 0;
    }
  }
  return column !== 0 ? `${out}\n` : out;
}

/** Résultat d'un signal envoyé par `kill` ou `pkill`. */
type Delivery =
  | { kind: "none" }
  | { kind: "eperm" }
  | { kind: "refused"; message: string }
  | { kind: "sent"; killed: boolean }
  /** Le shell qui exécute la commande s'est fermé (un processus de la session a été tué). */
  | { kind: "closed"; result: CommandResult };

/**
 * Envoie `sig` au processus `pid` de la machine courante, avec l'identité de la commande. Un processus de
 * la session du joueur (terminal, client ssh, sshd de la session, su/sudo, shell) qui en meurt ferme le
 * shell correspondant et ceux ouverts au-dessus ; ceux du terminal de kali restent ouverts.
 */
function deliver(ctx: CommandContext, pid: number, sig: number): Delivery {
  const { host, session, events } = ctx;
  const now = nowOf(ctx).getTime();
  const proc = tableOf(ctx).find((p) => p.pid === pid);
  if (!proc) return { kind: "none" };
  const cred = session.cred;
  if (!canSignal(cred, proc)) return { kind: "eperm" };
  const owner = sig === 0 ? null : session.frameOfProc(host, pid);
  if (owner) {
    const effect = frameEffect(proc, sig);
    if (effect === "ignore") return { kind: "sent", killed: false };
    if (owner.index === 0) {
      return { kind: "refused", message: `(CyberLab) le terminal de ta machine reste ouvert : ${proc.pid} (${comm(proc)}) n'a pas été arrêté.` };
    }
    if (effect === "stop") return { kind: "refused", message: "(CyberLab) suspendre un processus de ta propre session n'est pas simulé." };
    events.emit({ type: "process_killed", host: host.ip, pid, command: proc.command, signal: signalName(sig) ?? String(sig) });
    const frame = owner.frame;
    session.closeFrames(owner.index);
    // Le message vient du terminal d'en dessous (client ssh, bash), pas de la sortie de la commande.
    const m = closedMessage(frame.via === "login", frame.label, owner.role, sig);
    session.setClosedNotice({ stdout: m.stdout, stderr: m.stderr ?? "", exitCode: m.exitCode });
    return { kind: "closed", result: { stdout: "", exitCode: m.exitCode, exitShell: true } };
  }
  const r = sendSignal(host, pid, sig, cred, now);
  if (r.kind === "none") return { kind: "none" };
  if (r.kind === "eperm") return { kind: "eperm" };
  if (r.effect === "killed") {
    events.emit({ type: "process_killed", host: host.ip, pid, command: r.proc.command, signal: signalName(r.signal) ?? String(r.signal) });
    if (r.unit) {
      events.emit({ type: "service_changed", host: host.ip, service: r.unit.name, action: "killed", state: r.unit.state });
    }
  }
  return { kind: "sent", killed: r.effect === "killed" };
}

/** Effet d'un signal sur un processus de la session : un shell interactif ignore TERM, INT, QUIT. */
function frameEffect(p: Proc, sig: number): "ignore" | "stop" | "die" {
  if (sig === 17 || sig === 18 || sig === 23 || sig === 28) return "ignore";
  if (isInteractiveShell(p) && [2, 3, 15, 20, 21, 22].includes(sig)) return "ignore";
  if (sig >= 19 && sig <= 22) return "stop";
  return "die";
}

/** Ce que le terminal affiche quand un shell de la session est fermé par un signal. */
function closedMessage(ssh: boolean, label: string, role: string, sig: number): CommandResult {
  const base = { exitShell: true } as const;
  if (!ssh) return { ...base, stdout: "", stderr: signalText(sig), exitCode: 128 + sig };
  if (role === "client") {
    return sig === 9 ? { ...base, stdout: "", stderr: "Killed", exitCode: 137 } : { ...base, stdout: "", stderr: `Killed by signal ${sig}.`, exitCode: 255 };
  }
  if (role === "sshd") return { ...base, stdout: `Connection to ${label} closed by remote host.\nConnection to ${label} closed.\n`, exitCode: 255 };
  return { ...base, stdout: `Connection to ${label} closed.\n`, exitCode: 255 };
}

const kill: Command = {
  name: "kill",
  summary: "Envoie un signal à un processus (par défaut : demande d'arrêt, TERM).",
  manual: {
    synopsis: ["kill [-signal] pid...", "kill -s signal pid...", "kill -l"],
    description: [
      "kill envoie un signal à un processus, désigné par son numéro (PID, donné par ps). Par défaut, c'est SIGTERM (15), une demande polie d'arrêt ; SIGKILL (-9) arrête de force. Tu ne peux viser que tes propres processus ; root peut viser tous ceux de la machine.",
      "Un shell ignore SIGTERM : kill $$ ne le ferme pas, kill -9 $$ ferme la session ssh ou su (comme exit). Tuer le sshd de ta session ferme la connexion. Un processus relancé par cron revient tant que sa ligne est dans la crontab.",
    ],
    options: [
      ["-9", "SIGKILL : arrêt forcé (aussi -KILL, -s KILL)."],
      ["-15", "SIGTERM : demande d'arrêt, par défaut (aussi -TERM)."],
      ["-s nom", "le signal à envoyer, par son nom."],
      ["-l", "liste des signaux."],
    ],
    notSimulated: "les groupes de processus (kill 0, kill -- -PID) et les tâches (%1).",
    examples: [
      ["kill 4242", "demande au processus 4242 de s'arrêter."],
      ["kill -9 4242", "l'arrête de force."],
      ["kill -l", "la liste des signaux."],
    ],
    seeAlso: ["ps", "pkill", "pgrep"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1);
    if (args.length === 0) return fail(KILL_USAGE, 2);
    if (args[0] === "-l" || args[0] === "-L") {
      if (args.length === 1) return { stdout: signalTable(), exitCode: 0 };
      let stdout = "";
      for (const a of args.slice(1)) {
        if (/^\d+$/.test(a)) {
          const n = Number(a) > 128 ? Number(a) - 128 : Number(a);
          const name = signalName(n);
          if (name === null) return { stdout, stderr: `bash: kill: ${a}: invalid signal specification`, exitCode: 1 };
          stdout += `${name}\n`;
        } else {
          const n = signalNumber(a);
          if (n === null || n === 0) return { stdout, stderr: `bash: kill: ${a}: invalid signal specification`, exitCode: 1 };
          stdout += `${n}\n`;
        }
      }
      return { stdout, exitCode: 0 };
    }
    let sig = 15;
    let i = 0;
    if (args[0] === "-s" || args[0] === "-n") {
      const v = args[1];
      if (v === undefined) return fail(`bash: kill: ${args[0]}: option requires an argument\n${KILL_USAGE}`, 2);
      const n = args[0] === "-n" && !/^\d+$/.test(v) ? null : signalNumber(v);
      if (n === null) return fail(`bash: kill: ${v}: invalid signal specification`);
      sig = n;
      i = 2;
    } else if (args[0].startsWith("-") && args[0].length > 1 && args[0] !== "--") {
      const spec = args[0].slice(1);
      const n = signalNumber(spec);
      if (n === null) return fail(`bash: kill: ${spec}: invalid signal specification`);
      sig = n;
      i = 1;
    }
    if (args[i] === "--") i++;
    const targets = args.slice(i);
    if (targets.length === 0) return fail(KILL_USAGE, 2);
    if (targets.length > MAX_FILE_ARGS) return tooManyArgs("kill");
    // Commande interne de bash, ou programme /usr/bin/kill (procps) sous sudo, xargs, find -exec.
    const program = ctx.asProgram === true;
    const err = (pid: string, reason: string) => (program ? `kill: (${pid}): ${reason}` : `bash: kill: (${pid}) - ${reason}`);
    const errors: string[] = [];
    for (const t of targets) {
      checkBudget(ctx);
      if (t.startsWith("%") && !program) {
        errors.push(`bash: kill: ${t}: no such job`);
        continue;
      }
      if (!/^-?\d+$/.test(t)) {
        errors.push(program ? `kill: failed to parse argument: '${t}'` : `bash: kill: ${t}: arguments must be process or job IDs`);
        continue;
      }
      const pid = Number(t);
      if (pid <= 0) {
        errors.push(err(t, "(CyberLab) les groupes de processus (0 ou numéro négatif) ne sont pas simulés"));
        continue;
      }
      const d = deliver(ctx, pid, sig);
      if (d.kind === "none") errors.push(err(String(pid), "No such process"));
      else if (d.kind === "eperm") errors.push(err(String(pid), "Operation not permitted"));
      else if (d.kind === "refused") errors.push(err(String(pid), d.message));
      else if (d.kind === "closed") return { ...d.result, stderr: [...errors, d.result.stderr ?? ""].filter(Boolean).join("\n") };
    }
    return { stdout: "", stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

// ———————————————————————————————————————— pgrep, pkill

function pgrepCommand(tool: "pgrep" | "pkill"): Command {
  const usage = `Try \`${tool} --help' for more information.`;
  return {
    name: tool,
    summary: tool === "pgrep" ? "Cherche des processus par leur nom (affiche leurs numéros)." : "Envoie un signal aux processus trouvés par leur nom.",
    manual: {
      synopsis: [tool === "pgrep" ? "pgrep [-flaxicnov] [-u utilisateur] [-d sep] motif" : "pkill [-signal] [-fxinove] [-u utilisateur] motif"],
      description: [
        tool === "pgrep"
          ? "pgrep trouve les numéros (PID) des processus dont le nom correspond au motif, une expression régulière étendue. Le nom d'un processus fait au plus 15 caractères : avec -f, pgrep cherche dans toute la ligne de commande."
          : "pkill envoie un signal (SIGTERM par défaut, une demande d'arrêt) aux processus dont le nom correspond au motif, sans avoir à chercher leur numéro. Comme kill, il ne vise que tes processus, sauf pour root.",
        "Code de retour : 0 si au moins un processus correspond, 1 sinon.",
      ],
      options: [
        ["-f", "cherche dans la ligne de commande complète, pas seulement le nom."],
        ["-u nom", "seulement les processus de cet utilisateur."],
        ["-x", "le nom entier doit correspondre."],
        ["-i", "sans distinguer majuscules et minuscules."],
        ["-n", "seulement le plus récent ; -o : le plus ancien."],
        ["-v", "inverse : les processus qui ne correspondent pas."],
        ...((tool === "pgrep"
          ? [
              ["-l", "affiche aussi le nom."],
              ["-a", "affiche aussi la ligne de commande."],
              ["-c", "affiche seulement le nombre."],
              ["-d sep", "séparateur entre les numéros (un retour à la ligne par défaut)."],
            ]
          : [
              ["-9", "le signal à envoyer : -9 ou -KILL (arrêt forcé), -15 ou -TERM (aussi --signal)."],
              ["-c", "affiche le nombre de processus visés."],
              ["-e", "affiche chaque processus arrêté."],
            ]) as [string, string][]),
      ],
      notSimulated: "-g, -s, -t, -P, --ns, -w.",
      examples:
        tool === "pgrep"
          ? [
              ["pgrep -a cron", "numéro et commande du démon cron."],
              ["pgrep -u www-data", "les processus de www-data."],
              ["pgrep -c sshd", "combien de processus sshd."],
            ]
          : [
              ["pkill -f miner.sh", "arrête les processus dont la commande contient miner.sh."],
              ["sudo pkill -9 -u www-data", "arrête de force tous les processus de www-data."],
            ],
      seeAlso: tool === "pgrep" ? ["pkill", "ps", "kill"] : ["pgrep", "kill", "ps"],
    },
    run(ctx) {
      const args = ctx.argv.slice(1);
      let full = false;
      let listName = false;
      let listFull = false;
      let exact = false;
      let icase = false;
      let count = false;
      let newest = false;
      let oldest = false;
      let invert = false;
      let echo = false;
      let delim = "\n";
      let sig = 15;
      let users: Set<string> | null = null;
      let pattern: string | undefined;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (tool === "pkill" && /^-(\d+|[A-Z][A-Z0-9+-]*)$/.test(a) && signalNumber(a.slice(1)) !== null) {
          sig = signalNumber(a.slice(1))!;
          continue;
        }
        if (tool === "pkill" && (a === "--signal" || a.startsWith("--signal="))) {
          const v = a === "--signal" ? args[++i] : a.slice(9);
          const n = v === undefined ? null : signalNumber(v);
          if (n === null) return fail(`${tool}: Unknown signal "${v ?? ""}".\n${usage}`, 2);
          sig = n;
          continue;
        }
        if (a.startsWith("--")) return unsupportedOption(tool, a);
        if (a.startsWith("-") && a.length > 1) {
          for (let j = 1; j < a.length; j++) {
            const c = a[j];
            if (c === "u" || c === "d") {
              const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
              if (v === undefined) return fail(`${tool}: option requires an argument -- '${c}'\n${usage}`, 2);
              if (c === "d") delim = v;
              else users = new Set(v.split(",").filter(Boolean));
              break;
            }
            if (c === "f") full = true;
            else if (c === "x") exact = true;
            else if (c === "i") icase = true;
            else if (c === "c") count = true;
            else if (c === "n") newest = true;
            else if (c === "o") oldest = true;
            else if (c === "v") invert = true;
            else if (c === "l" && tool === "pgrep") listName = true;
            else if (c === "a" && tool === "pgrep") listFull = true;
            else if (c === "e" && tool === "pkill") echo = true;
            else return unsupportedOption(tool, `-${c}`);
          }
          continue;
        }
        if (pattern !== undefined) return fail(`${tool}: only one pattern can be provided\n${usage}`, 2);
        pattern = a;
      }
      if (pattern === undefined && users === null) return fail(`${tool}: no matching criteria specified\n${usage}`, 2);
      if (newest && oldest) return fail(`${tool}: -n and -o are mutually exclusive\n${usage}`, 2);
      const warnings: string[] = [];
      if (pattern !== undefined && !full && pattern.length > 15) {
        warnings.push(`${tool}: pattern that searches for process name longer than 15 characters will result in zero matches\nTry \`${tool} -f' option to match against the complete command line.`);
      }
      let regex: ReturnType<typeof compileGrep> | null = null;
      if (pattern !== undefined) {
        try {
          regex = compileGrep([pattern], { mode: "E", ignoreCase: icase, word: false, line: exact });
        } catch (e) {
          if (e instanceof RegexError) return fail(`${tool}: ${e.message}`, 2);
          throw e;
        }
      }
      const meter = new RegexMeter(ctx, workNotice(tool));
      let matched: Proc[] = [];
      try {
        for (const p of tableOf(ctx)) {
          const byUser = users === null || users.has(p.user);
          const byName = regex === null || meter.first(regex, full ? p.command : comm(p)) !== null;
          if ((byUser && byName) !== invert) matched.push(p);
        }
      } catch (e) {
        if (e instanceof RegexAbort) return fail(e.message, e.stopped ? 1 : 2);
        throw e;
      }
      const pick = (better: (a: Proc, b: Proc) => boolean) => (matched.length === 0 ? [] : [matched.reduce((m, p) => (better(p, m) ? p : m))]);
      const time = (p: Proc) => p.startedAt.getTime();
      if (newest) matched = pick((a, b) => time(a) > time(b) || (time(a) === time(b) && a.pid > b.pid));
      if (oldest) matched = pick((a, b) => time(a) < time(b) || (time(a) === time(b) && a.pid < b.pid));
      const stderr = [...warnings];
      if (tool === "pgrep") {
        const out = new TextOutput(ctx, tool);
        if (count) out.add(`${matched.length}\n`);
        else if (matched.length > 0) {
          const items = matched.map((p) => (listFull ? `${p.pid} ${p.command}` : listName ? `${p.pid} ${comm(p)}` : String(p.pid)));
          for (let k = 0; k < items.length && !out.done; k++) out.add(k === 0 ? items[k] : `${delim}${items[k]}`);
          out.add("\n");
        }
        return out.result(stderr, matched.length > 0 ? 0 : 1);
      }
      let signalled = 0;
      let stdout = "";
      for (const p of matched) {
        checkBudget(ctx);
        const d = deliver(ctx, p.pid, sig);
        if (d.kind === "eperm") stderr.push(`pkill: killing pid ${p.pid} failed: Operation not permitted`);
        else if (d.kind === "refused") stderr.push(`pkill: killing pid ${p.pid} failed: ${d.message}`);
        else if (d.kind === "closed") {
          const r = d.result;
          return { ...r, stdout: stdout + r.stdout, stderr: [...stderr, r.stderr ?? ""].filter(Boolean).join("\n") };
        } else if (d.kind === "sent") {
          signalled++;
          if (echo) stdout += `${comm(p)} killed (pid ${p.pid})\n`;
        }
      }
      if (count) stdout += `${matched.length}\n`;
      return { stdout, stderr: stderr.join("\n"), exitCode: signalled > 0 ? 0 : 1 };
    },
  };
}

// ———————————————————————————————————————— systemctl

const UNIT_TASKS_LIMIT = 2307;

/** Nom d'unité tapé : `ssh`, `ssh.service`, `sshd` (alias de Debian). */
function unitArg(arg: string): { name: string; shown: string } {
  let name = arg.endsWith(".service") ? arg.slice(0, -8) : arg;
  if (name === "sshd") name = "ssh";
  return { name, shown: arg.includes(".") ? arg : `${arg}.service` };
}

/** Horodatage de systemd : `Tue 2026-12-08 06:12:07 UTC`. */
const sdTime = (ms: number) => {
  const d = new Date(ms);
  return `${DAYS[d.getUTCDay()]} ${isoDay(d)} ${hhmmss(d)} UTC`;
};

/** Durée relative de systemd (`2 days ago`, `4h 32min ago`, `now`). */
function sdRelative(ms: number): string {
  if (ms <= 0) return "now";
  const s = Math.floor(ms / 1000);
  const Y = 31557600;
  const M = 2629800;
  const W = 604800;
  const D = 86400;
  const H = 3600;
  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (s >= Y) return `${pl(Math.floor(s / Y), "year", "years")} ${pl(Math.floor((s % Y) / M), "month", "months")} ago`;
  if (s >= M) return `${pl(Math.floor(s / M), "month", "months")} ${pl(Math.floor((s % M) / D), "day", "days")} ago`;
  if (s >= W) return `${pl(Math.floor(s / W), "week", "weeks")} ${pl(Math.floor((s % W) / D), "day", "days")} ago`;
  if (s >= 2 * D) return `${Math.floor(s / D)} days ago`;
  if (s >= 25 * H) return `1 day ${Math.floor((s - D) / H)}h ago`;
  if (s >= 6 * H) return `${Math.floor(s / H)}h ago`;
  if (s >= H) return `${Math.floor(s / H)}h ${Math.floor((s % H) / 60)}min ago`;
  if (s >= 300) return `${Math.floor(s / 60)}min ago`;
  if (s >= 60) return `${Math.floor(s / 60)}min ${s % 60}s ago`;
  if (s >= 1) return `${s}s ago`;
  return `${ms}ms ago`;
}

/** Durée de systemd (`format_timespan`, précision à la milliseconde) : `2d 7h 19min 53s`. */
function sdTimespan(ms: number): string {
  if (ms <= 0) return "0";
  let s = Math.floor(ms / 1000);
  const frac = ms % 1000;
  const parts: string[] = [];
  for (const [suffix, size] of [
    ["y", 31557600],
    ["month", 2629800],
    ["w", 604800],
    ["d", 86400],
    ["h", 3600],
    ["min", 60],
  ] as const) {
    if (s >= size) {
      parts.push(`${Math.floor(s / size)}${suffix}`);
      s %= size;
    }
  }
  if (s > 0 || frac > 0) parts.push(s === 0 && parts.length === 0 ? `${frac}ms` : frac > 0 ? `${s}.${String(frac).padStart(3, "0")}s` : `${s}s`);
  return parts.join(" ");
}

/** Mémoire de systemd (`9.0M`). */
function sdBytes(kib: number): string {
  if (kib >= 1024 * 1024) return `${(kib / 1024 / 1024).toFixed(1)}G`;
  if (kib >= 1024) return `${(kib / 1024).toFixed(1)}M`;
  return `${kib.toFixed(1)}K`;
}

/** Commande d'un processus telle que systemd l'affiche (un titre `nom: …` entre guillemets). */
const sdCommand = (p: Proc) => (/^\S+:\s/.test(p.command) ? `"${p.command}"` : p.command);

/**
 * Variantes de systemd selon le système : Ubuntu 20.04/22.04 (systemd 245/249) écrit « vendor preset »,
 * Debian 12, Kali et Ubuntu 24.04 « preset ». Sans root, Ubuntu (polkit installé, aucun agent dans une
 * session ssh) répond « Interactive authentication required. », Debian et Kali (sans polkit) « Access denied ».
 */
function systemdFlavor(host: Host): { preset: string; denied: string } {
  const os = host.os.toLowerCase();
  if (!os.includes("ubuntu")) return { preset: "preset", denied: "Access denied" };
  return { preset: /ubuntu (1\d|2[0-3])\./.test(os) ? "vendor preset" : "preset", denied: "Interactive authentication required." };
}

function statusBlock(host: Host, spec: UnitSpec, rt: UnitRuntime, now: Date): string {
  const name = spec.name;
  const nowMs = now.getTime();
  const procs = (host.processes ?? []).filter((p) => p.service === name).sort((a, b) => a.pid - b.pid);
  const bullet = rt.state === "active" ? "●" : rt.state === "failed" ? "×" : "○";
  const out: string[] = [`${bullet} ${name}.service${spec.description ? ` - ${spec.description}` : ""}`];
  out.push(`     Loaded: loaded (${spec.path}; ${spec.enable === "static" ? "static" : `enabled; ${systemdFlavor(host).preset}: enabled`})`);
  const since = `since ${sdTime(rt.since)}; ${sdRelative(nowMs - rt.since)}`;
  if (rt.state === "active") out.push(`     Active: active (running) ${since}`);
  else {
    const result = rt.exit?.startsWith("code=killed") ? "signal" : "exit-code";
    out.push(rt.state === "failed" ? `     Active: failed (Result: ${result}) ${since}` : `     Active: inactive (dead) ${since}`);
    if (rt.activeSince !== undefined) out.push(`   Duration: ${sdTimespan(rt.since - rt.activeSince)}`);
  }
  spec.docs.forEach((d, i) => out.push(i === 0 ? `       Docs: ${d}` : `             ${d}`));
  if (spec.pre && rt.prePid !== undefined) out.push(`    Process: ${rt.prePid} ExecStartPre=${spec.pre} (code=exited, status=0/SUCCESS)`);
  const main = procs.find((p) => p.pid === rt.mainPid);
  if (rt.mainPid !== undefined) out.push(`   Main PID: ${rt.mainPid} (${rt.state === "active" && main ? comm(main) : (rt.exit ?? "code=exited, status=0/SUCCESS")})`);
  const cpuMs = 20 + ((rt.mainPid ?? 0) % 80) + procs.reduce((t, p) => t + Math.floor((p.cpu * Math.max(0, nowMs - p.startedAt.getTime())) / 100), 0);
  if (rt.state === "active") {
    out.push(`      Tasks: ${procs.length} (limit: ${UNIT_TASKS_LIMIT})`);
    out.push(`     Memory: ${sdBytes(procs.reduce((t, p) => t + rssOf(p), 0))}`);
    out.push(`        CPU: ${sdTimespan(cpuMs)}`);
    const at = name.indexOf("@");
    out.push(`     CGroup: /system.slice/${at === -1 ? "" : `system-${name.slice(0, at)}.slice/`}${name}.service`);
    procs.forEach((p, i) => out.push(`             ${i === procs.length - 1 ? "└─" : "├─"}${p.pid} ${sdCommand(p)}`));
  } else out.push(`        CPU: ${sdTimespan(20 + ((rt.mainPid ?? 0) % 80))}`);
  return `${out.join("\n")}\n`;
}

const SYSTEMCTL_COMMANDS = new Set(["status", "is-active", "is-enabled", "is-failed", "start", "stop", "restart", "reload", "try-restart"]);

const systemctl: Command = {
  name: "systemctl",
  summary: "Consulte et pilote les services (systemd) : status, start, stop, restart.",
  manual: {
    synopsis: ["systemctl status|is-active|is-enabled service...", "systemctl start|stop|restart|reload service..."],
    description: [
      "systemctl montre si un service (un programme qui tourne en permanence : ssh, apache2, cron…) est actif, depuis quand et avec quels processus ; il le démarre, l'arrête ou le redémarre.",
      "Démarrer, arrêter et redémarrer demandent les droits de root (sudo systemctl restart apache2). Un service arrêté ne répond plus sur le réseau : nmap le voit fermé.",
    ],
    options: [
      ["status", "état du service, son processus principal, sa mémoire."],
      ["is-active", "affiche active ou inactive (code de retour 0 si actif)."],
      ["is-enabled", "dit si le service démarre avec la machine."],
      ["start", "démarre le service ; stop l'arrête."],
      ["restart", "le redémarre ; reload lui fait relire sa configuration."],
      ["--no-pager", "accepté, sans effet (aussi --full, -l, --no-legend)."],
    ],
    notSimulated: "systemctl seul, list-units, enable et disable, daemon-reload, et le journal (journalctl).",
    examples: [
      ["systemctl status ssh", "l'état du serveur SSH."],
      ["systemctl is-active cron", "active ou inactive."],
      ["sudo systemctl restart ssh", "redémarre le serveur SSH."],
    ],
    seeAlso: ["ps", "journalctl", "ss"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1);
    let quiet = false;
    const words: string[] = [];
    for (const a of args) {
      if (a === "--no-pager" || a === "--full" || a === "-l" || a === "--no-legend" || a === "--no-ask-password") continue;
      if (a === "-q" || a === "--quiet") quiet = true;
      else if (a.startsWith("-") && a.length > 1) return unsupportedOption("systemctl", a);
      else words.push(a);
    }
    const [command, ...units] = words;
    if (units.length > MAX_FILE_ARGS) return tooManyArgs("systemctl");
    if (command === undefined || !SYSTEMCTL_COMMANDS.has(command) || (command === "status" && units.length === 0)) {
      const what = command === undefined ? "systemctl seul (liste des unités)" : command === "status" ? "systemctl status sans service (état du système)" : `systemctl ${command}`;
      return notSimulated(`${what} n'est pas simulé. Tape « systemctl status <service> » (ssh, cron…).`);
    }
    if (units.length === 0) return fail("Too few arguments.");
    const host = ctx.host;
    const now = nowOf(ctx);
    const nowMs = now.getTime();
    tableOf(ctx);
    const specs = unitsOf(host);
    const out = new TextOutput(ctx, "systemctl");
    const errors: string[] = [];
    let code = 0;
    const state = (name: string) => unitState(host, name, nowMs);
    for (const arg of units) {
      checkBudget(ctx);
      const { name, shown } = unitArg(arg);
      const spec = specs.get(name);
      const rt = spec ? state(name) : undefined;
      switch (command) {
        case "status":
          if (!spec || !rt) {
            errors.push(`Unit ${shown} could not be found.`);
            code = 4;
            break;
          }
          if (out.length > 0) out.add("\n");
          out.add(statusBlock(host, spec, rt, now));
          if (rt.state !== "active" && code === 0) code = 3;
          break;
        case "is-active":
        case "is-failed": {
          const s = rt?.state ?? "inactive";
          if (!quiet) out.add(`${s}\n`);
          if (command === "is-active" && s !== "active") code = 3;
          break;
        }
        case "is-enabled":
          if (!spec) {
            errors.push(`Failed to get unit file state for ${shown}: No such file or directory`);
            code = 1;
          } else if (!quiet) out.add(`${spec.enable}\n`);
          break;
        default: {
          const verb = command;
          if (ctx.session.cred.uid !== 0) {
            errors.push(`Failed to ${verb} ${shown}: ${systemdFlavor(host).denied}`, `See system logs and 'systemctl status ${shown}' for details.`);
            code = 1;
            break;
          }
          if (!spec || !rt) {
            errors.push(`Failed to ${verb} ${shown}: Unit ${shown} ${verb === "stop" ? "not loaded" : "not found"}.`);
            code = 5;
            break;
          }
          const emit = (action: "start" | "stop" | "restart") =>
            ctx.events.emit({ type: "service_changed", host: host.ip, service: name, action, state: host.system!.units[name].state });
          const start = (action: "start" | "restart") => {
            if (!startUnit(host, name, nowMs)) {
              errors.push(`Job for ${name}.service failed.\nSee "systemctl status ${name}.service" and "journalctl -xeu ${name}.service" for details.`);
              code = 1;
            }
            emit(action);
          };
          if (verb === "start") {
            if (rt.state !== "active") start("start");
          } else if (verb === "stop") {
            if (rt.state === "active") {
              stopUnit(host, name, nowMs);
              emit("stop");
            }
          } else if (verb === "restart" || (verb === "try-restart" && rt.state === "active")) {
            if (rt.state === "active") stopUnit(host, name, nowMs);
            start("restart");
          } else if (verb === "reload" && rt.state !== "active") {
            errors.push(`${name}.service is not active, cannot reload.`);
            code = 1;
          }
        }
      }
    }
    if (command === "is-failed") code = units.some((u) => state(unitArg(u).name)?.state === "failed") ? 0 : 1;
    return out.result(errors, code);
  },
};

// ———————————————————————————————————————— crontab

const CRON_HEADER = "# DO NOT EDIT THIS FILE - edit the master and reinstall.";

/** Première erreur d'une crontab (`"fichier":ligne: bad minute`), ou `null`. */
function crontabError(content: string, name: string): string | null {
  const fields = ["minute", "hour", "day-of-month", "month", "day-of-week"];
  const names = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|sun|mon|tue|wed|thu|fri|sat)$/i;
  const all = content.split("\n");
  for (let i = 0; i < all.length; i++) {
    const line = all[i].trim();
    if (line === "" || line.startsWith("#") || /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) continue;
    const where = `"${name}":${i + 1}`;
    if (line.startsWith("@")) {
      const [kw, ...cmd] = line.split(/\s+/);
      if (!/^@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(kw)) return `${where}: bad time specifier`;
      if (cmd.length === 0) return `${where}: bad command`;
      continue;
    }
    const f = line.split(/\s+/);
    for (let k = 0; k < 5; k++) {
      const v = f[k];
      if (v === undefined || !v.split(",").every((x) => /^(\*|\d+(-\d+)?)(\/\d+)?$/.test(x) || names.test(x))) return `${where}: bad ${fields[k]}`;
    }
    if (f.length < 6) return `${where}: bad command`;
  }
  return null;
}

const crontab: Command = {
  name: "crontab",
  summary: "Affiche, installe ou supprime la table des tâches planifiées (cron) d'un utilisateur.",
  manual: {
    synopsis: ["crontab -l | -r | fichier [-u utilisateur]"],
    description: [
      "cron lance des commandes à heures fixes. Chaque utilisateur a sa table (crontab), rangée dans /var/spool/cron/crontabs (illisible directement : passe par crontab). Les tâches du système sont aussi dans /etc/crontab et /etc/cron.d/.",
      "Une ligne : minute heure jour-du-mois mois jour-de-la-semaine commande, avec * pour « toutes ». Une tâche suspecte qui relance un programme revient tant que sa ligne existe : retire la ligne avant de tuer le processus.",
    ],
    options: [
      ["-l", "affiche ta crontab."],
      ["-r", "supprime ta crontab."],
      ["fichier", "installe ce fichier comme ta crontab (- : l'entrée standard)."],
      ["-u nom", "la crontab d'un autre utilisateur (root seulement)."],
    ],
    notSimulated: "crontab -e (éditeur interactif), -i.",
    examples: [
      ["crontab -l", "ce que cron lance pour toi."],
      ["sudo crontab -u www-data -l", "la crontab de www-data."],
      ["crontab -l | grep -v miner > c.txt", "garde toutes les lignes sauf une…"],
      ["crontab c.txt", "… puis installe la table nettoyée."],
    ],
    seeAlso: ["ps", "kill", "systemctl"],
  },
  run(ctx) {
    const { host, session } = ctx;
    const args = ctx.argv.slice(1);
    let user: string | undefined;
    let action: "l" | "r" | "e" | "install" | null = null;
    let file: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-u") {
        user = args[++i];
        if (user === undefined) return fail("crontab: option requires an argument -- 'u'\ncrontab: usage error: unrecognized option");
      } else if (a === "-l" || a === "-r" || a === "-e") action = a[1] as "l" | "r" | "e";
      else if (a === "-" || !a.startsWith("-")) {
        action = "install";
        file = a;
      } else return unsupportedOption("crontab", a);
    }
    if (action === "e") return notSimulated("crontab -e ouvre un éditeur interactif : non simulé. Écris la crontab dans un fichier, puis installe-la : « crontab fichier ».");
    if (action === null) return fail("crontab: usage error: file name must be specified for replace\nusage:\tcrontab [-u user] file\n\tcrontab [ -u user ] [ -i ] { -e | -l | -r }");
    const me = session.cred;
    if (user !== undefined && user !== me.user && me.uid !== 0) return fail("must be privileged to use -u");
    const target = user ?? me.user;
    const cred = credFor(host, target);
    if (!cred) return fail(`crontab: user \`${target}' unknown`);
    const path = `${CRONTABS_DIR}/${target}`;
    const current = readText(host, path);
    if (action === "l") {
      if (current === null) return fail(`no crontab for ${target}`);
      ctx.events.emit({ type: "file_read", host: host.ip, path });
      const shown = current.startsWith(CRON_HEADER) ? current.split("\n").slice(3).join("\n") : current;
      return { stdout: shown, exitCode: 0 };
    }
    if (action === "r") {
      if (current === null) return fail(`no crontab for ${target}`);
      host.vfs.remove(path);
      fileEvent(ctx, "file_deleted", path);
      return { stdout: "", exitCode: 0 };
    }
    let content: string;
    if (file === "-") content = ctx.stdin;
    else {
      try {
        const abs = host.vfs.resolve(session.cwd, file!, session.home);
        content = host.vfs.read(abs, me);
        ctx.events.emit({ type: "file_read", host: host.ip, path: abs });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return fail(`${file}: ${vfsMessage(e.code)}`);
      }
    }
    const error = crontabError(content, file!);
    if (error) return fail(`${error}\nerrors in crontab file, can't install.`);
    const installed = `${CRON_HEADER}\n# (${file} installed on ${ctime(nowOf(ctx))})\n# (Cron version -- $Id: crontab.c,v 2.13 1994/01/17 03:20:37 vixie Exp $)\n${content}${content === "" || content.endsWith("\n") ? "" : "\n"}`;
    try {
      ensureCrontabsDir(host);
      host.vfs.write(path, installed);
      host.vfs.setAttrs(path, { owner: cred.uid, group: CRONTAB_GID, mode: 0o600 });
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return fail(`crontab: ${path}: ${vfsMessage(e.code)}`);
    }
    fileEvent(ctx, current === null ? "file_created" : "file_modified", path);
    return { stdout: "", exitCode: 0 };
  },
};

// ———————————————————————————————————————— uptime, w, who, last

function uptimeText(host: Host, now: Date, users: number): string {
  const boot = host.system?.bootedAt ?? now.getTime();
  const up = Math.max(0, Math.floor((now.getTime() - boot) / 1000));
  const days = Math.floor(up / 86400);
  const hours = Math.floor((up % 86400) / 3600);
  const mins = Math.floor((up % 3600) / 60);
  let text = ` ${hhmmss(now)} up `;
  if (days > 0) text += `${days} ${days === 1 ? "day" : "days"}, `;
  text += hours > 0 ? `${String(hours).padStart(2)}:${p2(mins)}, ` : `${mins} min, `;
  text += `${String(users).padStart(2)} ${users === 1 ? "user" : "users"}, `;
  const load = (host.processes ?? []).reduce((t, p) => t + (p.stopped ? 0 : p.cpu), 0) / 100;
  return `${text} load average: ${load.toFixed(2)}, ${(load * 0.9).toFixed(2)}, ${(load * 0.8).toFixed(2)}`;
}

const uptime: Command = {
  name: "uptime",
  summary: "Depuis quand la machine tourne, combien d'utilisateurs, et sa charge.",
  manual: {
    synopsis: ["uptime [-p | -s]"],
    description: [
      "uptime affiche l'heure, la durée depuis le démarrage, le nombre de sessions ouvertes et la charge moyenne (le nombre de processus qui veulent le processeur, sur 1, 5 et 15 minutes).",
    ],
    options: [
      ["-p", "la durée en toutes lettres : up 2 days, 7 hours… (aussi --pretty)."],
      ["-s", "la date du démarrage (aussi --since)."],
    ],
    examples: [
      ["uptime", "depuis quand la machine tourne, et sa charge."],
      ["uptime -s", "la date du dernier démarrage."],
    ],
    seeAlso: ["w", "who", "ps"],
  },
  run(ctx) {
    const now = nowOf(ctx);
    const host = ctx.host;
    tableOf(ctx);
    const sessions = loginSessions(host, now.getTime());
    const flags = ctx.argv.slice(1);
    for (const f of flags) if (!["-p", "--pretty", "-s", "--since"].includes(f)) return unsupportedOption("uptime", f);
    const boot = host.system!.bootedAt;
    if (flags.some((f) => f === "-s" || f === "--since")) {
      const d = new Date(boot);
      return { stdout: `${isoDay(d)} ${hhmmss(d)}\n`, exitCode: 0 };
    }
    if (flags.length > 0) {
      const up = Math.floor((now.getTime() - boot) / 1000);
      const parts: string[] = [];
      const add = (n: number, one: string) => n > 0 && parts.push(`${n} ${one}${n === 1 ? "" : "s"}`);
      add(Math.floor(up / 604800), "week");
      add(Math.floor((up % 604800) / 86400), "day");
      add(Math.floor((up % 86400) / 3600), "hour");
      add(Math.floor((up % 3600) / 60), "minute");
      return { stdout: `up ${parts.join(", ") || "0 minutes"}\n`, exitCode: 0 };
    }
    return { stdout: `${uptimeText(host, now, sessions.length)}\n`, exitCode: 0 };
  },
};

/** `LOGIN@` de `w` (procps) : `13:32` ; `Tue06` dans la semaine ; `08Dec26` au-delà. */
function wLogin(login: Date, now: Date): string {
  const age = now.getTime() - login.getTime();
  if (age <= 12 * 3600_000 || isoDay(login) === isoDay(now)) return hhmm(login);
  if (age > 6 * 86400_000) return `${p2(login.getUTCDate())}${MONTHS[login.getUTCMonth()]}${p2(login.getUTCFullYear() % 100)}`;
  return `${DAYS[login.getUTCDay()]}${p2(login.getUTCHours())}`;
}

const w: Command = {
  name: "w",
  summary: "Qui est connecté et ce qu'il fait.",
  manual: {
    synopsis: ["w"],
    description: [
      "w affiche la ligne d'uptime, puis une ligne par session ouverte : utilisateur, terminal, adresse d'origine (FROM), heure de connexion et commande en cours (WHAT). Pratique pour repérer une connexion inattendue sur un serveur.",
    ],
    examples: [
      ["w", "qui est connecté, et ce qu'il fait."],
    ],
    notSimulated: "les options (-h, -s, -f, -i…) et le choix d'un utilisateur.",
    seeAlso: ["who", "last", "uptime", "ps"],
  },
  run(ctx) {
    if (ctx.argv.length > 1) return unsupportedOption("w", ctx.argv[1]);
    const now = nowOf(ctx);
    const host = ctx.host;
    tableOf(ctx);
    const sessions = loginSessions(host, now.getTime());
    const table = host.processes ?? [];
    const out = [uptimeText(host, now, sessions.length), "USER     TTY      FROM             LOGIN@   IDLE   JCPU   PCPU WHAT"];
    for (const s of sessions) {
      const mine = s.tty === ctx.session.tty && host === ctx.session.currentHost;
      const last = table.filter((p) => p.tty === s.tty).sort((a, b) => b.pid - a.pid)[0];
      const what = mine ? ctx.argv.join(" ") : (last?.command ?? "-bash");
      const login = wLogin(s.login, now);
      out.push(`${userCol(s.user)} ${s.tty.padEnd(8)} ${(s.from || "-").padEnd(16)} ${login.padEnd(7)} ${"0.00s".padStart(6)} ${"0.00s".padStart(6)} ${"0.00s".padStart(6)} ${what}`);
    }
    return { stdout: `${out.join("\n")}\n`, exitCode: 0 };
  },
};

const who: Command = {
  name: "who",
  summary: "Liste les sessions ouvertes sur la machine.",
  manual: {
    synopsis: ["who [-bH] [am i]"],
    description: [
      "who montre les sessions ouvertes : utilisateur, terminal, heure de connexion et adresse d'origine.",
    ],
    options: [
      ["-b", "date du dernier démarrage (aussi --boot)."],
      ["-H", "ajoute une ligne de titres (aussi --heading)."],
      ["am i", "seulement ta session."],
    ],
    examples: [
      ["who", "qui est connecté en ce moment."],
      ["who -b", "quand la machine a démarré."],
    ],
    notSimulated: "-a, -q, -r, -u, -l.",
    seeAlso: ["w", "last", "uptime"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1);
    const now = nowOf(ctx);
    const host = ctx.host;
    let header = false;
    let boot = false;
    let mine = false;
    if (args.length === 2 && args[0] === "am" && /^i$/i.test(args[1])) mine = true;
    else {
      for (const a of args) {
        if (a === "-H" || a === "--heading") header = true;
        else if (a === "-b" || a === "--boot") boot = true;
        else return unsupportedOption("who", a);
      }
    }
    tableOf(ctx);
    const when = (d: Date) => `${isoDay(d)} ${hhmm(d)}`;
    const out: string[] = header ? ["NAME     LINE         TIME             COMMENT"] : [];
    if (boot) out.push(`         system boot  ${when(new Date(host.system!.bootedAt))}`);
    else {
      for (const s of loginSessions(host, now.getTime())) {
        if (mine && (s.tty !== ctx.session.tty || host !== ctx.session.currentHost)) continue;
        out.push(`${s.user.padEnd(8)} ${s.tty.padEnd(12)} ${when(s.login)}${s.from ? ` (${s.from})` : ""}`);
      }
    }
    return { stdout: out.length > 0 ? `${out.join("\n")}\n` : "", exitCode: 0 };
  },
};

const WTMP = "/var/log/wtmp";

type WtmpRecord = { user: string; tty: string; host: string; login: number; logout: number | "still" | "running" | "crash" | "down" };

/** Enregistrements de `/var/log/wtmp` (texte : `utilisateur terminal origine|- connexion déconnexion|still|crash|down`). */
function parseWtmp(content: string): WtmpRecord[] {
  const out: WtmpRecord[] = [];
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const [user, tty, from, login, logout] = line.split(/\s+/);
    const at = Date.parse(login ?? "");
    if (user === undefined || tty === undefined || Number.isNaN(at)) continue;
    const end = logout === undefined || logout === "still" ? (user === "reboot" ? "running" : "still") : logout === "crash" || logout === "down" ? logout : Date.parse(logout);
    out.push({ user, tty: tty.replace(/-/g, " "), host: from === "-" || from === undefined ? "" : from, login: at, logout: typeof end === "number" && Number.isNaN(end) ? "still" : end });
  }
  return out;
}

/** Dernière analyse de `/var/log/wtmp` par machine (même contenu : même résultat). */
const wtmpCache = new WeakMap<Host, { content: string; records: WtmpRecord[] }>();

const last: Command = {
  name: "last",
  summary: "Historique des connexions et des démarrages (journal wtmp).",
  manual: {
    synopsis: ["last [-n n] [utilisateur...] [reboot]"],
    description: [
      "last liste les dernières connexions (qui, depuis où, quand, combien de temps) et les redémarrages, les plus récentes d'abord. « still logged in » : la session est encore ouverte.",
      "Dans CyberLab, /var/log/wtmp est un fichier texte (une connexion par ligne) au lieu d'un fichier binaire.",
    ],
    options: [["-n n", "seulement les n dernières lignes (aussi -5 pour -n 5)."]],
    examples: [
      ["last", "tout l'historique des connexions."],
      ["last -n 5 root", "les 5 dernières connexions de root."],
      ["last reboot", "les démarrages de la machine."],
    ],
    notSimulated: "-f fichier, -a, -i, -x, -F, lastb.",
    seeAlso: ["who", "w"],
  },
  run(ctx) {
    const args = ctx.argv.slice(1);
    let limit = Infinity;
    const names = new Set<string>();
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-n") {
        const v = args[++i];
        if (v === undefined || !/^\d+$/.test(v)) return fail(`last: invalid argument: '${v ?? ""}'`);
        limit = Number(v);
      } else if (/^-n\d+$/.test(a) || /^-\d+$/.test(a)) limit = Number(a.replace(/^-n?/, ""));
      else if (a.startsWith("-")) return unsupportedOption("last", a);
      else names.add(a);
    }
    const host = ctx.host;
    tableOf(ctx);
    let records: WtmpRecord[] = [];
    const file = host.vfs.stat(WTMP);
    if (file) {
      try {
        const content = host.vfs.read(WTMP, ctx.session.cred);
        // Lire le fichier coûte le travail de la ligne ; l'analyse est gardée tant qu'il ne change pas.
        if (!chargeText(ctx, content.length)) return fail(textWorkNotice("last"));
        const hit = wtmpCache.get(host);
        records = hit && hit.content === content ? [...hit.records] : parseWtmp(content);
        if (!hit || hit.content !== content) wtmpCache.set(host, { content, records: [...records] });
        ctx.events.emit({ type: "file_read", host: host.ip, path: WTMP });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return fail(`last: cannot open ${WTMP}: ${vfsMessage(e.code)}`);
      }
    } else {
      records.push({ user: "reboot", tty: "system boot", host: kernelOf(host).release, login: host.system!.bootedAt, logout: "running" });
    }
    for (const l of host.system?.logins ?? []) records.push({ user: l.user, tty: l.tty, host: l.from, login: l.login, logout: l.logout ?? "still" });
    const begins = records.length > 0 ? Math.min(...records.map((r) => r.login)) : (file?.mtime.getTime() ?? host.system!.bootedAt);
    const shown = records
      .map((r, i) => ({ r, i }))
      .sort((a, b) => b.r.login - a.r.login || b.i - a.i)
      .map((x) => x.r)
      .filter((r) => names.size === 0 || names.has(r.user))
      .slice(0, limit);
    const out = new TextOutput(ctx, "last");
    for (const r of shown) {
      if (out.done) break;
      let end: string;
      let length = "";
      if (r.logout === "still" || r.logout === "running") {
        end = "  still";
        length = r.logout === "still" ? "logged in" : "running";
      } else if (r.logout === "crash") end = "- crash";
      else if (r.logout === "down") end = "- down ";
      else {
        end = `- ${hhmm(new Date(r.logout))}`;
        const mins = Math.max(0, Math.floor((r.logout - r.login) / 60000));
        const days = Math.floor(mins / 1440);
        length = days > 0 ? `(${days}+${p2(Math.floor((mins % 1440) / 60))}:${p2(mins % 60)})` : ` (${p2(Math.floor(mins / 60))}:${p2(mins % 60)})`;
      }
      out.add(`${r.user.slice(0, 8).padEnd(8)} ${r.tty.slice(0, 12).padEnd(12)} ${r.host.slice(0, 16).padEnd(16)} ${shortCtime(new Date(r.login))} ${end.padEnd(7)} ${length}`.trimEnd() + "\n");
    }
    out.add(`\nwtmp begins ${ctime(new Date(begins))}\n`);
    return out.result([]);
  },
};

// ———————————————————————————————————————— uname, hostname

const uname: Command = {
  name: "uname",
  summary: "Affiche le système : noyau, version, nom de la machine, architecture.",
  manual: {
    synopsis: ["uname [-asnrvmo]"],
    description: [
      "uname décrit le système : nom et version du noyau Linux, nom de la machine, architecture. La version du noyau aide à chercher des failles connues.",
    ],
    options: [
      ["-a", "tout, sur une ligne (aussi --all)."],
      ["-s", "nom du noyau : Linux."],
      ["-n", "nom de la machine."],
      ["-r", "version du noyau."],
      ["-v", "date de compilation du noyau."],
      ["-m", "architecture : x86_64."],
      ["-o", "système : GNU/Linux."],
    ],
    examples: [
      ["uname -a", "tout sur le système."],
      ["uname -r", "seulement la version du noyau."],
    ],
    seeAlso: ["hostname", "cat"],
  },
  run(ctx) {
    const host = ctx.host;
    const k = kernelOf(host);
    const ubuntu = host.os.toLowerCase().includes("ubuntu");
    const values: Record<string, string> = {
      s: "Linux",
      n: host.hostname,
      r: k.release,
      v: k.version,
      m: "x86_64",
      p: ubuntu ? "x86_64" : "unknown",
      i: ubuntu ? "x86_64" : "unknown",
      o: "GNU/Linux",
    };
    const long: Record<string, string> = {
      "--all": "a",
      "--kernel-name": "s",
      "--nodename": "n",
      "--kernel-release": "r",
      "--kernel-version": "v",
      "--machine": "m",
      "--processor": "p",
      "--hardware-platform": "i",
      "--operating-system": "o",
    };
    const wanted = new Set<string>();
    for (const a of ctx.argv.slice(1)) {
      if (a.startsWith("--")) {
        if (!long[a]) return fail(`uname: unrecognized option '${a}'\nTry 'uname --help' for more information.`);
        wanted.add(long[a]);
      } else if (a.startsWith("-") && a.length > 1) {
        for (const c of a.slice(1)) {
          if (!"asnrvmpio".includes(c)) return fail(`uname: invalid option -- '${c}'\nTry 'uname --help' for more information.`);
          wanted.add(c);
        }
      } else return fail(`uname: extra operand '${a}'\nTry 'uname --help' for more information.`);
    }
    if (wanted.size === 0) wanted.add("s");
    const order = wanted.has("a") ? ["s", "n", "r", "v", "m", ...(values.p !== "unknown" ? ["p"] : []), ...(values.i !== "unknown" ? ["i"] : []), "o"] : ["s", "n", "r", "v", "m", "p", "i", "o"].filter((c) => wanted.has(c));
    return { stdout: `${order.map((c) => values[c]).join(" ")}\n`, exitCode: 0 };
  },
};

const hostname: Command = {
  name: "hostname",
  summary: "Affiche le nom de la machine (ou ses adresses avec -I).",
  manual: {
    synopsis: ["hostname [-s|-f|-d|-I|-i]"],
    description: [
      "hostname affiche le nom de la machine : utile pour savoir où tu es après plusieurs ssh. L'invite le montre aussi (recrue@kali).",
    ],
    options: [
      ["-s", "nom court, avant le premier point (aussi --short)."],
      ["-f", "nom complet, avec le domaine (aussi --fqdn, --long)."],
      ["-d", "le domaine (aussi --domain)."],
      ["-I", "toutes les adresses IP de la machine (aussi --all-ip-addresses)."],
      ["-i", "l'adresse associée au nom dans /etc/hosts (aussi --ip-address)."],
    ],
    notSimulated: "changer le nom de la machine (hostname nom), -F, -y.",
    examples: [
      ["hostname", "le nom de la machine."],
      ["hostname -I", "ses adresses IP."],
    ],
    seeAlso: ["uname", "ip"],
  },
  run(ctx) {
    const host = ctx.host;
    const args = ctx.argv.slice(1);
    const name = host.hostname;
    const dot = name.indexOf(".");
    const operand = args.find((a) => !a.startsWith("-"));
    if (operand !== undefined) {
      if (ctx.session.cred.uid !== 0) return fail("hostname: you must be root to change the host name");
      return notSimulated("changer le nom de la machine n'est pas simulé.");
    }
    const opt = args[0];
    if (args.length > 1) return unsupportedOption("hostname", args[1]);
    switch (opt) {
      case undefined:
        return { stdout: `${name}\n`, exitCode: 0 };
      case "-s":
      case "--short":
        return { stdout: `${dot === -1 ? name : name.slice(0, dot)}\n`, exitCode: 0 };
      case "-f":
      case "--fqdn":
      case "--long":
        return { stdout: `${name}\n`, exitCode: 0 };
      case "-d":
      case "--domain":
        return { stdout: `${dot === -1 ? "" : name.slice(dot + 1)}\n`, exitCode: 0 };
      case "-I":
      case "--all-ip-addresses":
        return { stdout: `${host.ip} \n`, exitCode: 0 };
      case "-i":
      case "--ip-address": {
        const short = dot === -1 ? name : name.slice(0, dot);
        const entry = (readText(host, "/etc/hosts") ?? "")
          .split("\n")
          .map((l) => l.replace(/#.*/, "").trim().split(/\s+/))
          .find((f) => f.length > 1 && f.slice(1).some((n) => n === name || n === short));
        return { stdout: `${entry?.[0] ?? host.ip}\n`, exitCode: 0 };
      }
      default:
        return unsupportedOption("hostname", opt);
    }
  },
};

// ———————————————————————————————————————— which, type

/** Commandes internes de bash 5.2. */
export const BASH_BUILTINS = new Set(
  "alias bg bind break builtin caller cd command compgen complete compopt continue declare dirs disown echo enable eval exec exit export false fc fg getopts hash help history jobs kill let local logout mapfile popd printf pushd pwd read readarray readonly return set shift shopt source suspend test times trap true type typeset ulimit umask unalias unset wait . : [".split(
    " ",
  ),
);
/** Mots-clés de bash. */
const BASH_KEYWORDS = new Set("if then else elif fi case esac for select while until do done in function time { } ! [[ ]] coproc".split(" "));
/** Commandes internes qui existent aussi comme programmes (`/usr/bin/echo`). */
const ALSO_PROGRAMS = new Set(["echo", "printf", "pwd", "test", "[", "true", "false", "kill"]);
/** Programmes rangés dans /usr/sbin ; les commandes du jeu dans /usr/local/bin. */
const SBIN = new Set(["ifconfig"]);
const LOCAL = new Set(["submit", "hint"]);

/** Dossier d'installation d'une commande simulée (`null` : commande interne seulement, ou inconnue). */
function installDir(session: ShellSession, name: string): string | null {
  if (!session.registry.get(name) || SHELL_ONLY.has(name) || (BASH_BUILTINS.has(name) && !ALSO_PROGRAMS.has(name))) return null;
  return SBIN.has(name) ? "/usr/sbin" : LOCAL.has(name) ? "/usr/local/bin" : "/usr/bin";
}

/** Fusion de /usr (Debian 12) : /bin et /sbin sont /usr/bin et /usr/sbin. */
const merged = (dir: string) => (dir === "/bin" ? "/usr/bin" : dir === "/sbin" ? "/usr/sbin" : dir);

/**
 * Emplacements de `name` dans PATH, dans l'ordre (commandes simulées et fichiers exécutables). Chaque
 * dossier essayé dépense une unité du travail de la ligne : épuisé, la recherche s'arrête (`WorkStop`).
 */
function pathLookup(ctx: CommandContext, name: string): string[] {
  const { session, host } = ctx;
  const cred: Cred = session.cred;
  const executable = (abs: string) => {
    const st = host.vfs.stat(abs, cred);
    return st !== null && st.kind === "file" && (st.mode & 0o111) !== 0;
  };
  if (name.includes("/")) {
    const abs = host.vfs.resolve(session.cwd, name, session.home);
    const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
    const base = abs.slice(abs.lastIndexOf("/") + 1);
    return installDir(session, base) === merged(dir) || executable(abs) ? [name] : [];
  }
  const found: string[] = [];
  const path = session.env.get("PATH") ?? "";
  for (const raw of path.split(":")) {
    if (!spendWork(ctx)) throw new WorkStop();
    const dir = raw === "" ? "." : raw.replace(/\/+$/, "") || "/";
    const abs = dir.startsWith("/") ? `${dir}/${name}` : host.vfs.resolve(session.cwd, `${dir}/${name}`, session.home);
    const full = dir.startsWith("/") ? `${dir === "/" ? "" : dir}/${name}` : `${dir}/${name}`;
    if (installDir(session, name) === merged(dir) || executable(abs)) {
      if (!found.includes(full)) found.push(full);
    }
  }
  return found;
}

/** Travail de la ligne épuisé pendant une recherche dans PATH. */
class WorkStop extends Error {}

const which: Command = {
  name: "which",
  summary: "Indique quel programme sera lancé pour une commande (chemin dans PATH).",
  manual: {
    synopsis: ["which [-a] commande..."],
    description: [
      "which cherche le programme d'une commande dans les dossiers de la variable PATH et affiche son chemin. Rien n'est affiché pour une commande interne du shell (cd) : utilise type.",
    ],
    options: [["-a", "tous les emplacements, pas seulement le premier."]],
    examples: [
      ["which nmap", "affiche /usr/bin/nmap."],
      ["which ifconfig", "affiche /usr/sbin/ifconfig."],
    ],
    seeAlso: ["type", "whereis"],
  },
  run(ctx) {
    let all = false;
    let silent = false;
    const names: string[] = [];
    for (const a of ctx.argv.slice(1)) {
      if (/^-[as]+$/.test(a)) {
        if (a.includes("a")) all = true;
        if (a.includes("s")) silent = true;
      } else if (a.startsWith("-")) return fail(`Illegal option ${a}\nUsage: /usr/bin/which [-as] args`, 2);
      else names.push(a);
    }
    if (names.length === 0) return { stdout: "", exitCode: 1 };
    if (names.length > MAX_FILE_ARGS) return tooManyArgs("which");
    let stdout = "";
    let missing = false;
    for (const n of names) {
      let found: string[];
      try {
        found = pathLookup(ctx, n);
      } catch (e) {
        if (e instanceof WorkStop) return { stdout, stderr: workNotice("which"), exitCode: 1 };
        throw e;
      }
      if (found.length === 0) missing = true;
      if (!silent) for (const f of all ? found : found.slice(0, 1)) stdout += `${f}\n`;
    }
    return { stdout, exitCode: missing ? 1 : 0 };
  },
};

const type: Command = {
  name: "type",
  summary: "Indique comment le shell comprend un nom : mot-clé, commande interne ou programme.",
  manual: {
    synopsis: ["type [-tapPf] nom..."],
    description: [
      "type dit comment le shell comprend un nom : un mot-clé (for), une commande interne (cd, echo) ou un programme, avec son chemin.",
    ],
    options: [
      ["-t", "un seul mot : keyword, builtin ou file."],
      ["-a", "toutes les possibilités : commande interne et programmes."],
      ["-p", "le chemin du programme, s'il n'y a pas de commande interne du même nom."],
      ["-P", "le chemin du programme, toujours."],
      ["-f", "ignore les fonctions (sans effet : CyberLab n'a pas de fonctions)."],
    ],
    notSimulated: "les alias et les fonctions.",
    examples: [
      ["type cd", "cd is a shell builtin."],
      ["type ls", "ls is /usr/bin/ls."],
      ["type -a echo", "echo est à la fois interne et un programme."],
    ],
    seeAlso: ["which", "help"],
  },
  run(ctx) {
    let terse = false;
    let all = false;
    let pathOnly = false;
    let forcePath = false;
    const names: string[] = [];
    let options = true;
    for (const a of ctx.argv.slice(1)) {
      if (options && a === "--") options = false;
      else if (options && /^-[taPpf]+$/.test(a)) {
        for (const c of a.slice(1)) {
          if (c === "t") terse = true;
          else if (c === "a") all = true;
          else if (c === "p") pathOnly = true;
          else if (c === "P") forcePath = true;
        }
      } else if (options && a.startsWith("-") && a.length > 1) {
        return fail(`bash: type: ${a.slice(0, 2)}: invalid option\ntype: usage: type [-afptP] name [name ...]`, 2);
      } else {
        options = false;
        names.push(a);
      }
    }
    if (names.length > MAX_FILE_ARGS) return tooManyArgs("type");
    let stdout = "";
    const errors: string[] = [];
    for (const n of names) {
      const keyword = BASH_KEYWORDS.has(n) && !forcePath;
      const builtin = BASH_BUILTINS.has(n) && !forcePath;
      let paths: string[];
      try {
        paths = pathLookup(ctx, n);
      } catch (e) {
        if (e instanceof WorkStop) return { stdout, stderr: [...errors.filter(Boolean), workNotice("type")].join("\n"), exitCode: 1 };
        throw e;
      }
      const lines: string[] = [];
      if (keyword && !pathOnly) lines.push(terse ? "keyword" : `${n} is a shell keyword`);
      if (builtin && !pathOnly && (all || lines.length === 0)) lines.push(terse ? "builtin" : `${n} is a shell builtin`);
      if (all || (lines.length === 0 && !(pathOnly && (keyword || builtin)))) {
        for (const p of all ? paths : paths.slice(0, 1)) lines.push(terse ? "file" : pathOnly || forcePath ? p : `${n} is ${p}`);
      }
      if (lines.length === 0) {
        if (!terse && !pathOnly && !forcePath) errors.push(`bash: type: ${n}: not found`);
        else if (!(pathOnly && (keyword || builtin))) errors.push("");
        continue;
      }
      stdout += `${(all ? lines : lines.slice(0, 1)).join("\n")}\n`;
    }
    const shown = errors.filter((e) => e !== "");
    return { stdout, stderr: shown.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

// ———————————————————————————————————————— non simulés

function notSimulatedCommand(name: string, summary: string, message: string, page: Omit<ManPage, "synopsis" | "notSimulated">): Command {
  return {
    name,
    summary,
    manual: { synopsis: [name], notSimulated: message, ...page },
    run: () => notSimulated(`${name} : ${message}`),
  };
}

const notSimulatedCommands: Command[] = [
  notSimulatedCommand("top", "Processus en temps réel (non simulé : utilise ps aux).", "programme plein écran qui se rafraîchit en continu. Utilise « ps aux » (processus, %CPU, %MEM) à la place.", {
    description: ["Sur un vrai Linux, top affiche en continu les processus qui consomment le plus de processeur et de mémoire. Dans CyberLab, utilise ps aux, qui donne les mêmes colonnes (%CPU, %MEM) en une fois."],
    examples: [
      ["ps aux", "tous les processus, avec %CPU et %MEM."],
      ["ps aux | sort -k3 -rn | head -5", "les 5 processus qui consomment le plus de processeur."],
    ],
    seeAlso: ["ps", "htop", "kill"],
  }),
  notSimulatedCommand("htop", "Processus en temps réel (non simulé : utilise ps aux).", "programme plein écran interactif. Utilise « ps aux » à la place.", {
    description: ["Sur un vrai Linux, htop est une version interactive et colorée de top. Dans CyberLab, utilise ps aux."],
    examples: [
      ["ps aux", "tous les processus, avec %CPU et %MEM."],
      ["ps -ef", "tous les processus, avec leur parent."],
    ],
    seeAlso: ["ps", "top", "kill"],
  }),
  notSimulatedCommand("watch", "Relance une commande en boucle (non simulé).", "relancer une commande en boucle à l'écran n'est pas simulé. Lance la commande toi-même quand tu veux la revoir.", {
    description: ["Sur un vrai Linux, watch relance une commande toutes les deux secondes et affiche son résultat en plein écran. Dans CyberLab, relance la commande toi-même (flèche du haut, puis Entrée)."],
    examples: [
      ["ss -tn", "les connexions du moment : relance-la pour voir l'évolution."],
      ["ps aux | grep miner", "relance cette recherche quand tu veux."],
    ],
    seeAlso: ["history", "ps"],
  }),
  notSimulatedCommand("whereis", "Emplacements d'un programme et de son manuel (non simulé : utilise which).", "utilise « which » ou « type » pour trouver un programme.", {
    description: ["Sur un vrai Linux, whereis cherche le programme, les sources et la page de manuel d'une commande. Dans CyberLab, utilise which ou type."],
    examples: [
      ["which nmap", "le chemin du programme nmap."],
      ["type -a echo", "toutes les formes d'echo."],
    ],
    seeAlso: ["which", "type"],
  }),
  notSimulatedCommand(
    "journalctl",
    "Journal de systemd (non simulé : journaux dans /var/log).",
    "le journal de systemd n'est pas simulé : les journaux sont des fichiers sous /var/log (par exemple « less /var/log/auth.log »).",
    {
      description: ["Sur un vrai Linux, journalctl lit le journal de systemd (journalctl -u ssh : les messages du service ssh). Dans CyberLab, les journaux sont des fichiers texte sous /var/log : lis-les avec less, tail ou grep."],
      examples: [
        ["ls /var/log", "les journaux de la machine."],
        ["tail -n 20 /var/log/auth.log", "les derniers événements d'authentification."],
        ["grep sshd /var/log/auth.log", "les messages du serveur SSH."],
      ],
      seeAlso: ["systemctl", "less", "tail", "grep"],
    },
  ),
];

export const systemCommands: Command[] = [
  ps,
  kill,
  pgrepCommand("pgrep"),
  pgrepCommand("pkill"),
  systemctl,
  crontab,
  uptime,
  w,
  who,
  last,
  uname,
  hostname,
  which,
  type,
  ...notSimulatedCommands,
];
