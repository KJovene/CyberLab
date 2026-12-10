import { canRead, S_ISGID, S_ISUID, S_ISVTX } from "../world/perm";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { baseName, joinShown } from "./files";
import { humanSize, missingOperand, parseOptions, q } from "./fs";
import { checkBudget, MAX_FILE_ARGS, MAX_OUTPUT, tooManyArgs } from "./limits";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Commandes qui décrivent des fichiers sans les modifier : `file` (type par signatures fixes du contenu),
 * `du`, `df` (disque simulé), `tree`, `realpath`, `basename`, `dirname`. Messages de GNU coreutils, de
 * `file` 5.4x et de `tree` 2.x.
 */

const lines = (l: string[]) => l.join("\n");
const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });
const join = (dir: string, name: string) => (dir === "/" ? `/${name}` : `${dir}/${name}`);

function tools(ctx: CommandContext) {
  const { host, session } = ctx;
  return { vfs: host.vfs, cred: session.cred, abs: (p: string) => host.vfs.resolve(session.cwd, p, session.home) };
}

function reason(e: unknown): string {
  if (!(e instanceof VfsError)) throw e;
  return vfsMessage(e.code);
}

// ———————————————————————————————————————— file

const ELF = "ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2, for GNU/Linux 3.2.0, stripped";

const FILE_USAGE = lines([
  "Usage: file [-bcCdEhikLlNnprsSvzZ0] [--apple] [--extension] [--mime-encoding]",
  "            [--mime-type] [-e <testname>] [-F <separator>]  [-f <namefile>]",
  "            [-m <magicfiles>] [-P <parameter=value>] [--exclude-quiet]",
  "            <file> ...",
  "       file -C [-m <magicfiles>]",
  "       file [--help]",
]);

const be32 = (s: string, at: number) => ((s.charCodeAt(at) << 24) | (s.charCodeAt(at + 1) << 16) | (s.charCodeAt(at + 2) << 8) | s.charCodeAt(at + 3)) >>> 0;
const le16 = (s: string, at: number) => s.charCodeAt(at) | (s.charCodeAt(at + 1) << 8);

const PNG_COLORS: Record<number, string> = { 0: "grayscale", 2: "RGB", 3: "colormap", 4: "gray+alpha", 6: "RGBA" };

/** Texte : ASCII ou UTF-8, lignes très longues, fins de ligne. */
function textKind(content: string, executable: boolean): string {
  const base = /[^\x00-\x7f]/.test(content) ? "Unicode text, UTF-8 text" : "ASCII text";
  const parts = [executable ? `${base} executable` : base];
  let longest = 0;
  for (const l of content.split("\n")) longest = Math.max(longest, l.replace(/\r$/, "").length);
  if (longest > 300) parts.push(`with very long lines (${longest})`);
  if (content.includes("\r\n")) parts.push("with CRLF line terminators");
  else if (!content.includes("\n")) parts.push("with no line terminators");
  return parts.join(", ");
}

/** Interpréteur d'une ligne `#!` : nom donné par `file`. */
function scriptKind(line: string): string {
  const m = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(line);
  if (!m) return "a script";
  const prog = baseName(m[1]) === "env" && m[2] ? m[2] : baseName(m[1]);
  if (prog === "bash") return "Bourne-Again shell script";
  if (prog === "sh" || prog === "dash") return "POSIX shell script";
  if (/^python[\d.]*$/.test(prog)) return "Python script";
  if (prog === "perl") return "Perl script";
  if (prog === "ruby") return "Ruby script";
  return `a ${m[1]}${m[2] ? ` ${m[2]}` : ""} script`;
}

/** Type d'un contenu par signatures fixes (comme les « magic » de `file`). */
export function magic(content: string): string {
  if (content === "") return "empty";
  if (content.startsWith("\x7fELF")) return ELF;
  if (content.startsWith("\x89PNG\r\n\x1a\n")) {
    if (content.length < 29 || content.slice(12, 16) !== "IHDR") return "PNG image data";
    const color = PNG_COLORS[content.charCodeAt(25)] ?? "unknown";
    const interlace = content.charCodeAt(28) === 1 ? "interlaced" : "non-interlaced";
    return `PNG image data, ${be32(content, 16)} x ${be32(content, 20)}, ${content.charCodeAt(24)}-bit/color ${color}, ${interlace}`;
  }
  const gif = /^GIF8([79])a/.exec(content);
  if (gif) return content.length >= 10 ? `GIF image data, version 8${gif[1]}a, ${le16(content, 6)} x ${le16(content, 8)}` : "GIF image data";
  if (content.startsWith("\xff\xd8\xff")) return "JPEG image data";
  const pdf = /^%PDF-(\d\.\d)/.exec(content);
  if (pdf) return `PDF document, version ${pdf[1]}`;
  if (content.startsWith("PK\x03\x04")) return "Zip archive data, at least v2.0 to extract";
  if (content.startsWith("\x1f\x8b")) return "gzip compressed data, from Unix";
  // Caractères de contrôle (hors tabulation, fins de ligne, saut de page, échappement) : données binaires.
  if (/[\x00-\x07\x0e-\x1a\x1c-\x1f\x7f]/.test(content)) return "data";
  if (content.startsWith("#!")) return `${scriptKind(content.slice(0, content.indexOf("\n") === -1 ? undefined : content.indexOf("\n")))}, ${textKind(content, true)}`;
  const trimmed = content.trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(content);
      return "JSON text data";
    } catch {
      // pas du JSON : texte
    }
  }
  if (content.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----")) return "OpenSSH private key";
  if (content.startsWith("-----BEGIN RSA PRIVATE KEY-----")) return "PEM RSA private key";
  if (content.startsWith("-----BEGIN CERTIFICATE-----")) return "PEM certificate";
  if (content.startsWith("ssh-ed25519 ")) return "OpenSSH ED25519 public key";
  if (content.startsWith("ssh-rsa ")) return "OpenSSH RSA public key";
  if (trimmed.startsWith("<?xml")) return `XML 1.0 document, ${textKind(content, false)}`;
  if (/^<!doctype html|^<html/i.test(trimmed)) return `HTML document, ${textKind(content, false)}`;
  return textKind(content, false);
}

const fileCmd: Command = {
  name: "file",
  summary: "Devine le type d'un fichier d'après son contenu.",
  manual: lines([
    "file [-b] [-L] fichier...",
    "",
    "À quoi ça sert : savoir ce que contient un fichier (texte, script, programme, image, JSON…)",
    "sans se fier à son extension : file regarde les premiers octets.",
    "",
    "Options :",
    "  -b  n'affiche pas le nom du fichier",
    "  -L  suit les liens symboliques",
    "",
    "Exemples :",
    "  file sauvegarde.bin     un « .bin » qui est en fait une archive ou une image ?",
    "  file /usr/bin/*         quels programmes sont des scripts ?",
    "",
    "Dans CyberLab, les types reconnus sont des signatures fixes : texte (ASCII, UTF-8), scripts,",
    "programmes ELF, JSON, PNG, GIF, JPEG, PDF, ZIP, gzip, clés SSH, HTML, XML.",
  ]),
  run(ctx) {
    const o = parseOptions("file", ctx.argv.slice(1), { flags: "bLh", long: { "--brief": "b", "--dereference": "L", "--no-dereference": "h" } });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return fail(FILE_USAGE);
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("file");
    const { vfs, cred, abs } = tools(ctx);
    const follow = o.flags.has("L");
    const describe = (name: string): string => {
      const a = abs(name);
      let info: NodeInfo;
      try {
        info = vfs.inspect(a, { cred, follow });
      } catch (e) {
        return `cannot open \`${name}' (${reason(e)})`;
      }
      if (info.kind === "symlink") return `${vfs.stat(a, cred) ? "" : "broken "}symbolic link to ${info.target}`;
      const special = [info.mode & S_ISUID ? "setuid" : "", info.mode & S_ISGID ? "setgid" : "", info.mode & S_ISVTX ? "sticky" : ""].filter(Boolean);
      if (info.kind === "dir") return [...special, "directory"].join(", ");
      if (info.device) return `character special (${info.device.major}/${info.device.minor})`;
      if (!canRead(info, cred)) return [...special, "regular file, no read permission"].join(", ");
      let content: string;
      try {
        content = vfs.read(a, cred);
      } catch (e) {
        return `cannot open \`${name}' (${reason(e)})`;
      }
      const kind = magic(content);
      return special.length > 0 ? `${special.join(", ")} ${kind}` : kind;
    };
    const width = Math.max(...o.operands.map((n) => n.length));
    let stdout = "";
    for (const name of o.operands) {
      checkBudget(ctx);
      const desc = describe(name);
      stdout += o.flags.has("b") ? `${desc}\n` : `${`${name}:`.padEnd(width + 1)} ${desc}\n`;
    }
    return { stdout, exitCode: 0 };
  },
};

// ———————————————————————————————————————— du

/** Blocs de 1 Kio occupés par un nœud (allocation par blocs de 4 Kio, comme `ls -s`). */
const kblocks = (info: NodeInfo) => (info.kind === "dir" ? 4 : info.kind === "symlink" || info.device ? 0 : Math.ceil(info.size / 4096) * 4);

const du: Command = {
  name: "du",
  summary: "Affiche la place occupée par des fichiers et des dossiers.",
  manual: lines([
    "du [-s] [-h] [-a] [-c] [-d n] [chemin...]",
    "",
    "À quoi ça sert : savoir combien de place prend un dossier (en Kio, blocs de 1024 octets).",
    "Sans option, du affiche chaque sous-dossier puis le total du dossier demandé.",
    "",
    "Options :",
    "  -s    seulement le total de chaque chemin       Exemple : du -sh /var/log",
    "  -h    tailles lisibles (4.0K, 12M)",
    "  -a    affiche aussi les fichiers",
    "  -c    ajoute une ligne « total »",
    "  -d n  ne détaille pas au-delà de n niveaux (aussi --max-depth=n)",
    "",
    "Un dossier illisible donne « cannot read directory » ; il compte seulement pour lui-même.",
  ]),
  run(ctx) {
    const o = parseOptions("du", ctx.argv.slice(1), {
      flags: "shac",
      valued: "d",
      long: { "--summarize": "s", "--human-readable": "h", "--all": "a", "--total": "c", "--max-depth=": "d" },
    });
    if ("exitCode" in o) return o;
    const depthArg = o.values.get("d");
    if (depthArg !== undefined && !/^\d+$/.test(depthArg)) return fail(`du: invalid maximum depth ${q(depthArg)}\nTry 'du --help' for more information.`);
    const maxDepth = o.flags.has("s") ? 0 : depthArg !== undefined ? Number(depthArg) : Infinity;
    const paths = o.operands.length > 0 ? o.operands : ["."];
    if (paths.length > MAX_FILE_ARGS) return tooManyArgs("du");
    const { vfs, cred, abs } = tools(ctx);
    const fmt = (k: number) => (o.flags.has("h") ? humanSize(k * 1024) : String(k));
    const errors: string[] = [];
    let stdout = "";
    let grand = 0;
    const emit = (k: number, shown: string) => {
      if (stdout.length <= MAX_OUTPUT) stdout += `${fmt(k)}\t${shown}\n`;
    };
    for (const path of paths) {
      checkBudget(ctx);
      const a = abs(path);
      let info: NodeInfo;
      try {
        info = vfs.inspect(a, { cred, follow: false });
      } catch (e) {
        errors.push(`du: cannot access ${q(path)}: ${reason(e)}`);
        continue;
      }
      if (info.kind !== "dir") {
        emit(kblocks(info), path);
        grand += kblocks(info);
        continue;
      }
      // Post-ordre sans récursion : un dossier est affiché après son contenu.
      type Frame = { abs: string; shown: string; depth: number; names: string[]; i: number; total: number };
      const open = (fa: string, shown: string, depth: number): Frame => {
        let names: string[] = [];
        try {
          names = vfs.list(fa, cred);
        } catch (e) {
          errors.push(`du: cannot read directory ${q(shown)}: ${reason(e)}`);
        }
        return { abs: fa, shown, depth, names, i: 0, total: 4 };
      };
      const stack: Frame[] = [open(a, path, 0)];
      let steps = 0;
      while (stack.length > 0) {
        if (++steps % 64 === 0) checkBudget(ctx);
        const top = stack[stack.length - 1];
        if (top.i < top.names.length) {
          const name = top.names[top.i++];
          const ca = join(top.abs, name);
          const shown = joinShown(top.shown, name);
          let ci: NodeInfo;
          try {
            ci = vfs.inspect(ca, { cred, follow: false });
          } catch (e) {
            errors.push(`du: cannot access ${q(shown)}: ${reason(e)}`);
            continue;
          }
          if (ci.kind === "dir") stack.push(open(ca, shown, top.depth + 1));
          else {
            top.total += kblocks(ci);
            if (o.flags.has("a") && top.depth + 1 <= maxDepth) emit(kblocks(ci), shown);
          }
          continue;
        }
        stack.pop();
        if (top.depth <= maxDepth) emit(top.total, top.shown);
        if (stack.length > 0) stack[stack.length - 1].total += top.total;
        else grand += top.total;
      }
    }
    if (o.flags.has("c")) emit(grand, "total");
    return { stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

// ———————————————————————————————————————— df

/** Disque simulé (Kio) : système de fichiers racine d'environ 20 Gio, quelques tmpfs. */
const DISK_TOTAL = 20511312;
const DISK_SYSTEM = 6449936;
const DISK_RESERVED = 1048576;

interface Mount {
  source: string;
  total: number;
  used: number;
  avail: number;
  target: string;
}

const df: Command = {
  name: "df",
  summary: "Affiche l'espace libre des disques (disque simulé).",
  manual: lines([
    "df [-h] [chemin...]",
    "",
    "À quoi ça sert : voir la taille, l'espace utilisé et l'espace libre de chaque système de fichiers.",
    "",
    "Options :",
    "  -h  tailles lisibles (20G, 392M)",
    "      Exemple : df -h",
    "",
    "Avec un chemin, df n'affiche que le système de fichiers qui le contient (ici : /).",
    "Dans CyberLab, le disque est simulé : sa taille est fixe, l'espace utilisé suit tes fichiers.",
  ]),
  run(ctx) {
    const o = parseOptions("df", ctx.argv.slice(1), { flags: "h", long: { "--human-readable": "h" } });
    if ("exitCode" in o) return o;
    const { vfs, cred, abs } = tools(ctx);
    const used = DISK_SYSTEM + Math.ceil(vfs.usage() / 1024);
    const root: Mount = { source: "/dev/sda1", total: DISK_TOTAL, used, avail: DISK_TOTAL - DISK_RESERVED - used, target: "/" };
    const all: Mount[] = [
      { source: "tmpfs", total: 401084, used: 1180, avail: 399904, target: "/run" },
      root,
      { source: "tmpfs", total: 2005412, used: 0, avail: 2005412, target: "/dev/shm" },
      { source: "tmpfs", total: 5120, used: 0, avail: 5120, target: "/run/lock" },
    ];
    const errors: string[] = [];
    let shown = all;
    if (o.operands.length > 0) {
      shown = [];
      for (const p of o.operands) {
        try {
          vfs.inspect(abs(p), { cred, follow: true });
          shown.push(root);
        } catch (e) {
          errors.push(`df: ${p}: ${reason(e)}`);
        }
      }
      if (shown.length === 0) return fail(errors.join("\n"));
    }
    const human = o.flags.has("h");
    const size = (k: number) => (human ? humanSize(k * 1024) : String(k));
    const pct = (m: Mount) => `${m.used === 0 ? 0 : Math.ceil((m.used * 100) / (m.used + m.avail))}%`;
    const header = ["Filesystem", human ? "Size" : "1K-blocks", "Used", human ? "Avail" : "Available", "Use%", "Mounted on"];
    const rows = shown.map((m) => [m.source, size(m.total), size(m.used), size(m.avail), pct(m), m.target]);
    // Largeurs de GNU df : 14 pour la source, 5 pour les nombres, 4 pour Use%, au moins l'en-tête.
    const mins = [14, 5, 5, 5, 4, 0];
    const widths = mins.map((min, c) => Math.max(min, header[c].length, ...rows.map((r) => r[c].length)));
    const fmt = (r: string[]) =>
      r.map((cell, c) => (c === 0 ? cell.padEnd(widths[c]) : c === 5 ? cell : cell.padStart(widths[c]))).join(" ");
    return { stdout: [header, ...rows].map(fmt).join("\n") + "\n", stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

// ———————————————————————————————————————— tree

const tree: Command = {
  name: "tree",
  summary: "Affiche une arborescence de dossiers.",
  manual: lines([
    "tree [-a] [-d] [-L niveau] [dossier...]",
    "",
    "À quoi ça sert : voir d'un coup d'œil le contenu d'un dossier et de ses sous-dossiers.",
    "",
    "Options :",
    "  -a        montre aussi les fichiers cachés",
    "  -d        seulement les dossiers",
    "  -L n      ne descend pas au-delà de n niveaux     Exemple : tree -L 2 /etc",
    "",
    "À la fin, tree compte les dossiers et les fichiers affichés.",
    "Un dossier illisible est marqué [error opening dir].",
  ]),
  run(ctx) {
    const o = parseOptions("tree", ctx.argv.slice(1), { flags: "ad", valued: "L" });
    if ("exitCode" in o) return o;
    const levelArg = o.values.get("L");
    if (levelArg !== undefined && !(/^\d+$/.test(levelArg) && Number(levelArg) > 0)) return fail("tree: Invalid level, must be greater than 0.");
    const level = levelArg !== undefined ? Number(levelArg) : Infinity;
    const paths = o.operands.length > 0 ? o.operands : ["."];
    if (paths.length > MAX_FILE_ARGS) return tooManyArgs("tree");
    const { vfs, cred, abs } = tools(ctx);
    const out: string[] = [];
    let size = 0;
    let dirs = 0;
    let files = 0;
    let exitCode = 0;
    const push = (line: string) => {
      if (size <= MAX_OUTPUT) out.push(line);
      size += line.length + 1;
    };
    /** Éléments affichés d'un dossier, ou `null` s'il ne peut pas être ouvert. */
    const entries = (a: string): { name: string; abs: string }[] | null => {
      let names: string[];
      try {
        names = vfs.list(a, cred);
      } catch (e) {
        reason(e);
        return null;
      }
      return names
        .filter((n) => o.flags.has("a") || !n.startsWith("."))
        .map((n) => ({ name: n, abs: join(a, n) }))
        .filter((e) => !o.flags.has("d") || vfs.stat(e.abs, cred)?.kind === "dir");
    };
    for (const path of paths) {
      checkBudget(ctx);
      const a = abs(path);
      const top = vfs.stat(a, cred)?.kind === "dir" ? entries(a) : null;
      if (top === null) {
        push(`${path}  [error opening dir]`);
        exitCode = 2;
        continue;
      }
      push(path);
      type Frame = { prefix: string; items: { name: string; abs: string }[]; i: number; depth: number };
      const stack: Frame[] = [{ prefix: "", items: top, i: 0, depth: 1 }];
      let steps = 0;
      while (stack.length > 0) {
        if (++steps % 64 === 0) checkBudget(ctx);
        const f = stack[stack.length - 1];
        if (f.i >= f.items.length) {
          stack.pop();
          continue;
        }
        const item = f.items[f.i++];
        const last = f.i === f.items.length;
        const branch = `${f.prefix}${last ? "└── " : "├── "}`;
        const l = vfs.lstat(item.abs, cred);
        const isDir = vfs.stat(item.abs, cred)?.kind === "dir";
        if (isDir) dirs++;
        else files++;
        if (l?.kind === "symlink") {
          push(`${branch}${item.name} -> ${l.target}`);
          continue;
        }
        if (!isDir || f.depth >= level) {
          push(`${branch}${item.name}`);
          continue;
        }
        const sub = entries(item.abs);
        if (sub === null) {
          push(`${branch}${item.name}  [error opening dir]`);
          continue;
        }
        push(`${branch}${item.name}`);
        stack.push({ prefix: `${f.prefix}${last ? "    " : "│   "}`, items: sub, i: 0, depth: f.depth + 1 });
      }
    }
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const summary = o.flags.has("d") ? plural(dirs, "directory", "directories") : `${plural(dirs, "directory", "directories")}, ${plural(files, "file", "files")}`;
    return { stdout: `${out.join("\n")}\n\n${summary}\n`, exitCode };
  },
};

// ———————————————————————————————————————— realpath, basename, dirname

const realpath: Command = {
  name: "realpath",
  summary: "Affiche le chemin absolu d'un fichier, liens résolus.",
  manual: lines([
    "realpath chemin...",
    "",
    "À quoi ça sert : obtenir le chemin complet et réel d'un fichier (sans .., ni liens symboliques).",
    "Le dernier élément peut ne pas exister ; les dossiers avant lui, si.",
    "",
    "Exemples :",
    "  realpath ../notes          /home/recrue/notes",
    "  realpath /etc/alternatives/editor   où pointe vraiment ce lien ?",
  ]),
  run(ctx) {
    const o = parseOptions("realpath", ctx.argv.slice(1), { flags: "" });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("realpath");
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("realpath");
    const { vfs, cred, abs } = tools(ctx);
    let stdout = "";
    const errors: string[] = [];
    for (const p of o.operands) {
      const a = abs(p);
      try {
        stdout += `${vfs.realpath(a, cred)}\n`;
        continue;
      } catch (e) {
        if (!(e instanceof VfsError) || e.code !== "ENOENT" || a === "/") {
          errors.push(`realpath: ${p}: ${reason(e)}`);
          continue;
        }
      }
      // Dernier composant absent : son dossier doit exister.
      const parent = a.slice(0, a.lastIndexOf("/")) || "/";
      try {
        if (vfs.inspect(parent, { cred, follow: true }).kind !== "dir") throw new VfsError("ENOTDIR", parent);
        stdout += `${join(vfs.realpath(parent, cred), a.slice(a.lastIndexOf("/") + 1))}\n`;
      } catch (e) {
        errors.push(`realpath: ${p}: ${reason(e)}`);
      }
    }
    return { stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

const basename: Command = {
  name: "basename",
  summary: "Affiche le dernier élément d'un chemin (sans suffixe éventuel).",
  manual: lines([
    "basename chemin [suffixe]",
    "basename -a chemin...   |   basename -s suffixe chemin...",
    "",
    "À quoi ça sert : garder seulement le nom d'un fichier, sans les dossiers (utile dans les scripts).",
    "",
    "Exemples :",
    "  basename /var/log/auth.log        auth.log",
    "  basename /var/log/auth.log .log   auth",
    "  basename -s .txt a.txt b.txt      a puis b",
  ]),
  run(ctx) {
    const o = parseOptions("basename", ctx.argv.slice(1), { flags: "a", valued: "s", long: { "--multiple": "a", "--suffix=": "s" } });
    if ("exitCode" in o) return o;
    const ops = o.operands;
    if (ops.length === 0) return missingOperand("basename");
    const suffixOpt = o.values.get("s");
    const multiple = o.flags.has("a") || suffixOpt !== undefined;
    if (!multiple && ops.length > 2) return fail(`basename: extra operand ${q(ops[2])}\nTry 'basename --help' for more information.`);
    const names = multiple ? ops : [ops[0]];
    const suffix = multiple ? suffixOpt ?? "" : ops[1] ?? "";
    const strip = (b: string) => (suffix !== "" && b !== suffix && b.endsWith(suffix) ? b.slice(0, -suffix.length) : b);
    return { stdout: names.map((n) => `${strip(baseName(n))}\n`).join(""), exitCode: 0 };
  },
};

/** Dossier d'un chemin écrit, comme `dirname` : `a/b/` → `a`, `c` → `.`, `/` → `/`. */
function dirOf(path: string): string {
  const n = path.replace(/\/+$/, "");
  if (n === "") return path === "" ? "." : "/";
  const slash = n.lastIndexOf("/");
  if (slash === -1) return ".";
  return n.slice(0, slash).replace(/\/+$/, "") || "/";
}

const dirname: Command = {
  name: "dirname",
  summary: "Affiche le dossier d'un chemin (tout sauf le dernier élément).",
  manual: lines([
    "dirname chemin...",
    "",
    "À quoi ça sert : retirer le dernier élément d'un chemin (utile dans les scripts).",
    "",
    "Exemples :",
    "  dirname /var/log/auth.log   /var/log",
    "  dirname notes.txt           . (le dossier courant)",
  ]),
  run(ctx) {
    const o = parseOptions("dirname", ctx.argv.slice(1), { flags: "" });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("dirname");
    return { stdout: o.operands.map((p) => `${dirOf(p)}\n`).join(""), exitCode: 0 };
  },
};

export const fileInfoCommands: Command[] = [fileCmd, du, df, tree, realpath, basename, dirname];
