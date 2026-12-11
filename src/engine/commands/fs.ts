import { modeString } from "../world/perm";
import { groupName, userName } from "../world/users";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, MAX_OUTPUT, tooManyArgs } from "./limits";
import { chargeText, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

export function unsupportedOption(tool: string, opt: string): CommandResult {
  return {
    stdout: "",
    stderr: `${tool}: option '${opt}' non simulée dans CyberLab. Tape « man ${tool} » pour les options disponibles.`,
    exitCode: 2,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Au-delà de six mois (ou dans le futur), `ls -l` affiche l'année au lieu de l'heure. */
const SIX_MONTHS_MS = (365.2425 * 24 * 3600 * 1000) / 2;

/** Date de `ls -l` : `Dec  8 13:32`, ou `Dec  8  2025` pour une date de plus de six mois. */
export function lsDate(d: Date, now: Date): string {
  const day = String(d.getUTCDate()).padStart(2, " ");
  const recent = d.getTime() <= now.getTime() && now.getTime() - d.getTime() < SIX_MONTHS_MS;
  if (!recent) return `${MONTHS[d.getUTCMonth()]} ${day}  ${d.getUTCFullYear()}`;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[d.getUTCMonth()]} ${day} ${hh}:${mm}`;
}

/** Taille lisible de GNU (`-h`) : arrondie au-dessus, une décimale sous 10 (`1.3K`, `4.0K`, `12M`). */
export function humanSize(bytes: number): string {
  if (bytes < 1024) return String(bytes);
  const units = ["K", "M", "G", "T"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  if (v < 10) {
    const r = Math.ceil(v * 10) / 10;
    if (r < 10) return `${r.toFixed(1)}${units[u]}`;
    v = r;
  }
  const r = Math.ceil(v);
  if (r >= 1024 && u < units.length - 1) return `1.0${units[u + 1]}`;
  return `${r}${units[u]}`;
}

/** Lettre de type de `ls -l` et `stat`. */
export function typeChar(info: NodeInfo): "-" | "d" | "l" | "c" {
  if (info.kind === "dir") return "d";
  if (info.kind === "symlink") return "l";
  return info.device ? "c" : "-";
}

/** Nom entre apostrophes, comme les messages de GNU coreutils (`'a b'`, `"l'été"`). */
export function q(name: string): string {
  return name.includes("'") ? `"${name}"` : `'${name}'`;
}

/** Événement de fichier sur l'hôte de la commande (`file_created`, `file_modified`, `file_deleted`). */
export function fileEvent(ctx: Pick<CommandContext, "events" | "host">, type: "file_created" | "file_modified" | "file_deleted", path: string): void {
  ctx.events.emit({ type, host: ctx.host.ip, path });
}

/** `outil: missing operand` (ou `missing file operand`) suivi de l'invitation de GNU, code 1. */
export function missingOperand(tool: string, what = "operand"): CommandResult {
  return { stdout: "", stderr: `${tool}: missing ${what}\nTry '${tool} --help' for more information.`, exitCode: 1 };
}

/** Options reconnues par une commande. */
export interface OptionSpec {
  /** Lettres sans valeur (`-rf`). */
  flags: string;
  /** Lettres suivies d'une valeur (`-m 700`, `-m700`). */
  valued?: string;
  /** Options longues : `--recursive` → `r` ; avec `=` final, une valeur (`--max-depth=1`). */
  long?: Record<string, string>;
}

export interface ParsedOptions {
  flags: Set<string>;
  values: Map<string, string>;
  operands: string[];
}

/**
 * Options à la GNU : regroupées (`-rf`), n'importe où avant `--`, valeur collée ou séparée. Une option
 * inconnue donne le message « non simulée » (code 2).
 */
export function parseOptions(tool: string, args: string[], spec: OptionSpec): ParsedOptions | CommandResult {
  const out: ParsedOptions = { flags: new Set(), values: new Map(), operands: [] };
  const needValue = (opt: string): CommandResult => ({
    stdout: "",
    stderr: `${tool}: option requires an argument -- '${opt}'\nTry '${tool} --help' for more information.`,
    exitCode: 1,
  });
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      out.operands.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const long = spec.long ?? {};
      const eq = a.indexOf("=");
      if (eq !== -1) {
        const name = a.slice(0, eq + 1);
        if (!Object.hasOwn(long, name)) return unsupportedOption(tool, a.slice(0, eq));
        out.values.set(long[name], a.slice(eq + 1));
      } else if (Object.hasOwn(long, a)) {
        out.flags.add(long[a]);
      } else if (Object.hasOwn(long, `${a}=`)) {
        if (i + 1 >= args.length) return { stdout: "", stderr: `${tool}: option '${a}' requires an argument\nTry '${tool} --help' for more information.`, exitCode: 1 };
        out.values.set(long[`${a}=`], args[++i]);
      } else return unsupportedOption(tool, a);
      continue;
    }
    if (!a.startsWith("-") || a === "-") {
      out.operands.push(a);
      continue;
    }
    for (let j = 1; j < a.length; j++) {
      const ch = a[j];
      if (spec.valued?.includes(ch)) {
        const v = j + 1 < a.length ? a.slice(j + 1) : args[++i];
        if (v === undefined) return needValue(ch);
        out.values.set(ch, v);
        break;
      }
      if (!spec.flags.includes(ch)) return unsupportedOption(tool, `-${ch}`);
      out.flags.add(ch);
    }
  }
  return out;
}

/** Message d'erreur d'un outil GNU sur un fichier (`outil: nom: raison`). */
export function fileError(tool: string, name: string, e: VfsError): string {
  return `${tool}: ${name}: ${vfsMessage(e.code)}`;
}

/** Blocs de 1 Kio comme `ls -l`, `du` (allocation par blocs de 4 Kio, 4 par dossier) ; déterministe. */
export const blocksOf = (info: NodeInfo) => (info.kind === "dir" ? 4 : info.kind === "symlink" || info.device ? 0 : Math.ceil(info.size / 4096) * 4);

interface LsOptions {
  long: boolean;
  all: boolean;
  almostAll: boolean;
  human: boolean;
  recursive: boolean;
  byTime: boolean;
  bySize: boolean;
  dirOnly: boolean;
  reverse: boolean;
}

/** Entrée d'un listing : `info` absent quand elle n'a pas pu être lue (dossier sans droit `x`). */
interface LsEntry {
  name: string;
  abs: string;
  info: NodeInfo | null;
}

const LS_FLAGS: Record<string, keyof LsOptions | null> = {
  l: "long",
  a: "all",
  A: "almostAll",
  h: "human",
  R: "recursive",
  t: "byTime",
  S: "bySize",
  d: "dirOnly",
  r: "reverse",
  "1": null,
};

const ls: Command = {
  name: "ls",
  summary: "Liste le contenu d'un répertoire.",
  manual: {
    synopsis: ["ls [-lahRtSdrA1] [chemin...]"],
    description: [
      "ls liste les fichiers et les dossiers d'un répertoire (le répertoire courant sans chemin). C'est la première commande à taper pour savoir où tu es et ce qu'il y a autour.",
      "Avec -l, chaque ligne commence par le type et les droits : -rw-r--r-- est un fichier (-), d un dossier, l un lien ; puis rwx pour le propriétaire, le groupe et les autres (r lire, w écrire, x exécuter ou traverser). Viennent ensuite le nombre de liens, le propriétaire, le groupe, la taille, la date et le nom.",
      "Les fichiers dont le nom commence par un point sont cachés : seuls -a et -A les montrent.",
    ],
    options: [
      ["-l", "format détaillé : droits, liens, propriétaire, groupe, taille, date, nom."],
      ["-a", "montre aussi les fichiers cachés, ainsi que . et .. (le dossier et son parent)."],
      ["-A", "comme -a, sans . ni .."],
      ["-h", "avec -l, tailles lisibles (4.0K, 12M)."],
      ["-R", "descend dans tous les sous-dossiers."],
      ["-t", "trie par date de modification, le plus récent d'abord."],
      ["-S", "trie par taille, le plus gros d'abord."],
      ["-r", "inverse l'ordre du tri."],
      ["-d", "montre le dossier lui-même, pas son contenu."],
      ["-1", "un nom par ligne."],
    ],
    notSimulated: "-i (numéros d'inode), les options longues (--color, --sort…).",
    examples: [
      ["ls -la", "tout le dossier courant, fichiers cachés compris, en détail."],
      ["ls -l /etc/passwd /etc/shadow", "compare les droits de deux fichiers sensibles."],
      ["ls -ld /tmp", "les droits du dossier /tmp lui-même (le t final : sticky)."],
      ["ls -lt /var/log", "les journaux modifiés le plus récemment en premier."],
    ],
    seeAlso: ["cd", "tree", "stat", "find"],
  },
  run(ctx) {
    const { argv, session, host, world } = ctx;
    const opts: LsOptions = { long: false, all: false, almostAll: false, human: false, recursive: false, byTime: false, bySize: false, dirOnly: false, reverse: false };
    const paths: string[] = [];
    let endOfOptions = false;
    for (const arg of argv.slice(1)) {
      if (!endOfOptions && arg === "--") endOfOptions = true;
      else if (!endOfOptions && arg.startsWith("--")) return unsupportedOption("ls", arg);
      else if (!endOfOptions && arg.startsWith("-") && arg.length > 1) {
        for (const ch of arg.slice(1)) {
          if (!Object.hasOwn(LS_FLAGS, ch)) return unsupportedOption("ls", `-${ch}`);
          const key = LS_FLAGS[ch];
          if (key) opts[key] = true;
        }
      } else paths.push(arg);
    }
    if (paths.length > MAX_FILE_ARGS) return tooManyArgs("ls");
    const explicit = paths.length > 0;
    if (!explicit) paths.push(".");

    const vfs = host.vfs;
    const cred = session.cred;
    const now = world.clock();
    const stderr: string[] = [];
    let exitCode = 0;
    let produced = 0;

    const sort = (entries: LsEntry[]): LsEntry[] => {
      const byName = (a: LsEntry, b: LsEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      const sorted = [...entries].sort((a, b) => {
        if (opts.bySize && a.info && b.info && a.info.size !== b.info.size) return b.info.size - a.info.size;
        if (opts.byTime && !opts.bySize && a.info && b.info && a.info.mtime.getTime() !== b.info.mtime.getTime()) {
          return b.info.mtime.getTime() - a.info.mtime.getTime();
        }
        return byName(a, b);
      });
      return opts.reverse ? sorted.reverse() : sorted;
    };

    /** Lignes d'un bloc (`ls -l` aligne les colonnes de tout le bloc). */
    const render = (entries: LsEntry[], withTotal: boolean): string => {
      if (!opts.long) return entries.map((e) => `${e.name}\n`).join("");
      const rows = entries.map((e) => {
        const i = e.info;
        if (!i) return { mode: "-?????????", nlink: "?", owner: "?", group: "?", size: "?", date: "           ?", name: e.name };
        const size = i.device ? `${i.device.major}, ${i.device.minor}` : opts.human ? humanSize(i.size) : String(i.size);
        return {
          mode: modeString(typeChar(i), i.mode),
          nlink: String(i.nlink),
          owner: userName(host, i.owner),
          group: groupName(host, i.group),
          size,
          date: lsDate(i.mtime, now),
          name: i.kind === "symlink" ? `${e.name} -> ${i.target}` : e.name,
        };
      });
      const w = (k: "nlink" | "owner" | "group" | "size") => Math.max(0, ...rows.map((r) => r[k].length));
      const [wl, wo, wg, ws] = [w("nlink"), w("owner"), w("group"), w("size")];
      const lines = rows.map((r) => `${r.mode} ${r.nlink.padStart(wl)} ${r.owner.padEnd(wo)} ${r.group.padEnd(wg)} ${r.size.padStart(ws)} ${r.date} ${r.name}\n`);
      if (!withTotal) return lines.join("");
      const blocks = entries.reduce((n, e) => n + (e.info ? blocksOf(e.info) : 0), 0);
      return `total ${opts.human ? humanSize(blocks * 1024) : blocks}\n${lines.join("")}`;
    };

    /** Contenu d'un dossier ; `null` s'il ne peut pas être ouvert (message déjà écrit). */
    const listDir = (abs: string, shown: string, top: boolean): { body: string; subdirs: { abs: string; shown: string }[] } | null => {
      let names: string[];
      try {
        names = vfs.list(abs, cred);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        stderr.push(`ls: cannot open directory '${shown}': ${vfsMessage(e.code)}`);
        // Comme GNU : 2 pour un argument de la ligne de commande, 1 pour un sous-dossier de -R.
        exitCode = top ? 2 : Math.max(exitCode, 1);
        return null;
      }
      const child = (name: string) => (name === "." ? abs : name === ".." ? vfs.resolve(abs, "..", "/") : abs === "/" ? `/${name}` : `${abs}/${name}`);
      const shownChild = (name: string) => (shown.endsWith("/") ? `${shown}${name}` : `${shown}/${name}`);
      const visible = [...(opts.all ? [".", ".."] : []), ...names.filter((n) => opts.all || opts.almostAll || !n.startsWith("."))];
      const needInfo = opts.long || opts.byTime || opts.bySize || opts.recursive;
      const entries: LsEntry[] = [];
      for (const name of visible) {
        let info: NodeInfo | null = null;
        if (needInfo) {
          try {
            info = vfs.inspect(child(name), { cred, follow: false });
          } catch (e) {
            if (!(e instanceof VfsError)) throw e;
            stderr.push(`ls: cannot access '${shownChild(name)}': ${vfsMessage(e.code)}`);
            if (exitCode === 0) exitCode = 1;
          }
        }
        entries.push({ name, abs: child(name), info });
        if (entries.length * 64 > MAX_OUTPUT) break; // la sortie sera tronquée de toute façon
      }
      const sorted = sort(entries);
      const subdirs = opts.recursive
        ? sorted.filter((e) => e.info?.kind === "dir" && e.name !== "." && e.name !== "..").map((e) => ({ abs: e.abs, shown: shownChild(e.name) }))
        : [];
      return { body: render(sorted, true), subdirs };
    };

    // Arguments : fichiers d'abord (un seul bloc), puis chaque dossier.
    const files: LsEntry[] = [];
    const dirs: LsEntry[] = [];
    for (const p of paths) {
      const abs = vfs.resolve(session.cwd, p, session.home);
      let info: NodeInfo;
      try {
        vfs.checkSlash(p, abs, cred);
        const followed = !opts.long && !opts.dirOnly;
        try {
          info = vfs.inspect(abs, { cred, follow: followed });
        } catch (e) {
          // Lien cassé : ls le montre quand même.
          if (!(e instanceof VfsError) || e.code !== "ENOENT" || !followed) throw e;
          info = vfs.inspect(abs, { cred, follow: false });
        }
        // `ls -l lien/` ou un lien vers un dossier sans -l : le dossier pointé est listé.
        if (info.kind === "symlink" && !opts.dirOnly && p.endsWith("/")) info = vfs.inspect(abs, { cred, follow: true });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        stderr.push(`ls: cannot access '${p}': ${vfsMessage(e.code)}`);
        exitCode = 2;
        continue;
      }
      (info.kind === "dir" && !opts.dirOnly ? dirs : files).push({ name: p, abs, info });
    }

    const sections: string[] = [];
    if (files.length > 0) sections.push(render(sort(files), false));
    const header = explicit && paths.length > 1;
    const queue = sort(dirs).map((d) => ({ abs: d.abs, shown: d.name, top: true }));
    while (queue.length > 0) {
      checkBudget(ctx);
      const d = queue.shift()!;
      const listed = listDir(d.abs, d.shown, d.top);
      if (!listed) continue;
      const body = header || opts.recursive || sections.length > 0 ? `${d.shown}:\n${listed.body}` : listed.body;
      sections.push(body);
      produced += body.length;
      if (produced > MAX_OUTPUT) break;
      queue.unshift(...listed.subdirs.map((sd) => ({ ...sd, top: false })));
    }
    return { stdout: sections.join("\n"), stderr: stderr.join("\n"), exitCode };
  },
};

const pwd: Command = {
  name: "pwd",
  summary: "Affiche le répertoire courant.",
  manual: {
    synopsis: ["pwd"],
    description: [
      "pwd affiche le chemin complet du dossier où tu te trouves (le répertoire courant). L'invite en montre souvent une version courte : ~ désigne ton dossier personnel.",
    ],
    examples: [
      ["pwd", "affiche par exemple /home/recrue."],
      ["cd /var/log && pwd", "vérifie où tu es après un déplacement."],
    ],
    notSimulated: "les options -L et -P.",
    seeAlso: ["cd", "ls"],
  },
  run({ argv, session }) {
    const option = argv[1];
    if (option !== undefined && option !== "--" && option.startsWith("-") && option.length > 1) return unsupportedOption("pwd", option);
    return { stdout: session.cwd + "\n", exitCode: 0 };
  },
};

/** Options d'affichage de `cat` (`-n -b -s -E -T -v`, `-A` = `-vET`, `-e` = `-vE`, `-t` = `-vT`). */
interface CatOptions {
  number: boolean;
  nonBlank: boolean;
  squeeze: boolean;
  ends: boolean;
  tabs: boolean;
  nonPrinting: boolean;
}

const CAT_LETTERS: Record<string, (keyof CatOptions)[]> = {
  n: ["number"],
  b: ["nonBlank"],
  s: ["squeeze"],
  E: ["ends"],
  T: ["tabs"],
  v: ["nonPrinting"],
  A: ["nonPrinting", "ends", "tabs"],
  e: ["nonPrinting", "ends"],
  t: ["nonPrinting", "tabs"],
  u: [],
};

const CAT_LONG: Record<string, string> = {
  "--number": "n",
  "--number-nonblank": "b",
  "--squeeze-blank": "s",
  "--show-ends": "E",
  "--show-tabs": "T",
  "--show-nonprinting": "v",
  "--show-all": "A",
};

/** Notation `^X` / `M-X` de `cat -v` pour un octet (la tabulation et la fin de ligne à part). */
function showByte(b: number, tabs: boolean): string {
  if (b === 9) return tabs ? "^I" : "\t";
  if (b >= 128) return `M-${showByte(b - 128, true)}`;
  if (b < 32) return `^${String.fromCharCode(b + 64)}`;
  if (b === 127) return "^?";
  return String.fromCharCode(b);
}

/** Une ligne (sans sa fin) affichée avec `-v`/`-T`. */
function showLine(line: string, o: CatOptions): string {
  if (!o.nonPrinting) return o.tabs ? line.replaceAll("\t", "^I") : line;
  // Ligne entièrement ASCII imprimable : rien à transformer (le cas courant, rapide).
  if (/^[\x20-\x7e]*$/.test(line)) return line;
  let out = "";
  for (const b of new TextEncoder().encode(line)) out += showByte(b, o.tabs);
  return out;
}

/**
 * Texte de `cat` avec options, ligne par ligne dans `out` (faux : sortie pleine ou travail épuisé) ;
 * `state.line` : numéro de ligne continu d'un fichier à l'autre (GNU).
 */
function catFormat(ctx: CommandContext, content: string, o: CatOptions, state: { line: number; blank: boolean }, out: TextOutput): boolean {
  const parts = content.split("\n");
  const last = parts.pop()!;
  const one = (line: string, eol: boolean): boolean => {
    const blank = line === "" && eol;
    if (o.squeeze && blank && state.blank) return true;
    state.blank = blank;
    if ((o.nonBlank ? !blank : o.number) && !out.add(`${String(++state.line).padStart(6, " ")}\t`)) return false;
    return out.add(showLine(line, o)) && (!eol || out.add(o.ends ? "$\n" : "\n"));
  };
  for (let i = 0; i < parts.length; i++) {
    if (i % 1024 === 0) checkBudget(ctx);
    if (!one(parts[i], true)) return false;
  }
  return last === "" || one(last, false);
}

function cat(ctx: CommandContext): CommandResult {
  const { argv, session, host, events, stdin } = ctx;
  const o: CatOptions = { number: false, nonBlank: false, squeeze: false, ends: false, tabs: false, nonPrinting: false };
  const files: string[] = [];
  const args = argv.slice(1);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      files.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const letter = CAT_LONG[a];
      if (letter === undefined) return unsupportedOption("cat", a);
      for (const k of CAT_LETTERS[letter]) o[k] = true;
      continue;
    }
    if (!a.startsWith("-") || a === "-") {
      files.push(a);
      continue;
    }
    for (const ch of a.slice(1)) {
      const keys = CAT_LETTERS[ch];
      if (keys === undefined) return unsupportedOption("cat", `-${ch}`);
      for (const k of keys) o[k] = true;
    }
  }
  const plain = !Object.values(o).some(Boolean);
  if (files.length === 0) files.push("-");
  if (files.length > MAX_FILE_ARGS) return tooManyArgs("cat");
  const out = new TextOutput(ctx, "cat");
  let stderr = "";
  let exitCode = 0;
  let stdinUsed = false;
  const state = { line: 0, blank: false };
  for (const a of files) {
    checkBudget(ctx);
    if (out.length >= MAX_INPUT) {
      stderr += INPUT_LIMIT_NOTICE + "\n";
      break;
    }
    let content: string;
    if (a === "-") {
      content = stdinUsed ? "" : stdin;
      stdinUsed = true;
    } else {
      const abs = host.vfs.resolve(session.cwd, a, session.home);
      try {
        host.vfs.checkSlash(a, abs, session.cred);
        content = host.vfs.read(abs, session.cred);
        events.emit({ type: "file_read", host: host.ip, path: abs });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        stderr += fileError("cat", a, e) + "\n";
        exitCode = 1;
        continue;
      }
    }
    // Travail de la ligne (comme les autres lecteurs de texte) : une boucle de cat sur un gros fichier s'arrête.
    if (!chargeText(ctx, content.length)) {
      stderr += textWorkNotice("cat") + "\n";
      exitCode = 1;
      break;
    }
    if (!(plain ? out.add(content) : catFormat(ctx, content, o, state, out)) && out.stopped) break;
  }
  if (out.stopped) {
    stderr += out.notice().join("\n");
    exitCode = 1;
  }
  return { stdout: out.text(), stderr: stderr.replace(/\n$/, ""), exitCode };
}

const catCommand: Command = {
  name: "cat",
  summary: "Affiche le contenu de fichiers.",
  manual: {
    synopsis: ["cat [-nbsAETv] [fichier...]"],
    description: [
      "cat affiche le contenu d'un ou plusieurs fichiers texte, les uns à la suite des autres. Sans fichier (ou avec -), il relit ce qu'on lui envoie par un tube (|).",
      "Il faut le droit de lecture (r) sur le fichier : sinon, « Permission denied ».",
    ],
    options: [
      ["-n", "numérote toutes les lignes."],
      ["-b", "numérote seulement les lignes non vides."],
      ["-s", "fusionne les lignes vides successives."],
      ["-A", "montre l'invisible : $ en fin de ligne, ^I pour une tabulation, ^M pour un retour chariot Windows."],
      ["-E", "seulement les $ de fin de ligne."],
      ["-T", "seulement les tabulations (^I)."],
      ["-v", "seulement les autres caractères invisibles."],
    ],
    examples: [
      ["cat /etc/passwd", "la liste des comptes de la machine."],
      ["cat -n /etc/hosts", "le fichier avec ses numéros de ligne."],
      ["cat -A /etc/hosts", "repère les espaces et tabulations cachés."],
      ["cat /etc/passwd | grep bash", "envoie le contenu à une autre commande."],
    ],
    seeAlso: ["less", "head", "tail", "grep"],
  },
  run: cat,
};

/** `less` et `more` : tout le texte d'un coup (comme `cat`), avec une note : la pagination n'est pas simulée. */
function pager(tool: "less" | "more"): Command {
  const note = `(CyberLab) ${tool} affiche tout le texte d'un coup : la pagination n'est pas simulée.`;
  return {
    name: tool,
    summary: `Affiche un fichier (dans CyberLab : tout d'un coup, sans pagination).`,
    manual: {
      synopsis: [`${tool} [fichier...]`],
      description: [
        tool === "less"
          ? "Sur un vrai Linux, less affiche un long fichier page par page : flèches pour avancer, / pour chercher, q pour quitter."
          : "Sur un vrai Linux, more affiche un long fichier écran par écran : espace pour avancer, q pour quitter.",
        `Dans CyberLab, ${tool} affiche tout le texte d'un coup, comme cat : fais défiler le terminal. Sans fichier, il lit ce qu'on lui envoie par un tube.`,
      ],
      notSimulated: `la pagination, la recherche et toutes les options de ${tool}.`,
      examples: [
        [`${tool} /var/log/auth.log`, "lit un journal."],
        [`grep sshd /var/log/auth.log | ${tool}`, "lit ce qu'on lui envoie par un tube."],
      ],
      seeAlso: ["cat", "head", "tail", "grep"],
    },
    run(ctx) {
      const { argv, session, host, events, stdin } = ctx;
      const args = argv.slice(1);
      for (const a of args) if (a.startsWith("-") && a.length > 1) return unsupportedOption(tool, a);
      if (args.length === 0) {
        if (stdin === "") {
          return tool === "less"
            ? { stdout: "", stderr: 'Missing filename ("less --help" for help)', exitCode: 1 }
            : { stdout: "", stderr: "more: bad usage\nTry 'more --help' for more information.", exitCode: 1 };
        }
        return { stdout: stdin, stderr: note, exitCode: 0 };
      }
      if (args.length > MAX_FILE_ARGS) return tooManyArgs(tool);
      let stdout = "";
      const errors: string[] = [];
      for (const a of args) {
        checkBudget(ctx);
        if (stdout.length >= MAX_INPUT) {
          errors.push(INPUT_LIMIT_NOTICE);
          break;
        }
        const abs = host.vfs.resolve(session.cwd, a, session.home);
        try {
          host.vfs.checkSlash(a, abs, session.cred);
          stdout += host.vfs.read(abs, session.cred);
          events.emit({ type: "file_read", host: host.ip, path: abs });
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
          if (tool === "more") errors.push(`more: cannot open ${a}: ${vfsMessage(e.code)}`);
          else errors.push(e.code === "EISDIR" ? `${a} is a directory` : `${a}: ${vfsMessage(e.code)}`);
        }
      }
      const failed = errors.length > 0;
      return { stdout, stderr: [...(stdout !== "" ? [note] : []), ...errors].join("\n"), exitCode: failed ? 1 : 0 };
    },
  };
}

export const fsCommands: Command[] = [ls, pwd, catCommand, pager("less"), pager("more")];
