import { VfsError, type NodeInfo } from "../world/vfs";
import { baseName, fail, join, joinShown, reason, tools } from "./fileutil";
import { blocksOf, humanSize, missingOperand, parseOptions, q } from "./fs";
import { checkBudget, MAX_FILE_ARGS, MAX_OUTPUT, spendWork, tooManyArgs, workNotice } from "./limits";
import type { Command } from "./types";

/**
 * Commandes qui décrivent des fichiers sans les modifier : `du`, `df` (disque simulé), `tree`,
 * `realpath`, `basename`, `dirname` (`file` : `filetype.ts`). Messages de GNU coreutils et de `tree` 2.x.
 */

// ———————————————————————————————————————— du

const du: Command = {
  name: "du",
  summary: "Affiche la place occupée par des fichiers et des dossiers.",
  manual: {
    synopsis: ["du [-shac] [-d n] [chemin...]"],
    description: [
      "du montre la place occupée par des dossiers et des fichiers, en Kio (blocs de 1024 octets). Sans option, il affiche chaque sous-dossier puis le total du dossier demandé.",
      "Un dossier illisible donne « cannot read directory » : il ne compte que pour lui-même.",
    ],
    options: [
      ["-s", "seulement le total de chaque chemin (aussi --summarize)."],
      ["-h", "tailles lisibles : 4.0K, 12M (aussi --human-readable)."],
      ["-a", "affiche aussi les fichiers (aussi --all)."],
      ["-c", "ajoute une ligne « total » (aussi --total)."],
      ["-d n", "ne détaille pas au-delà de n niveaux (aussi --max-depth=n)."],
    ],
    examples: [
      ["du -sh /var/log", "la taille totale des journaux."],
      ["du -h -d 1 /home", "la place prise par chaque dossier personnel."],
    ],
    notSimulated: "--apparent-size, -b, -k, -m, --exclude, -x.",
    seeAlso: ["df", "ls"],
  },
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
        vfs.checkSlash(path, a, cred);
        info = vfs.inspect(a, { cred, follow: path.endsWith("/") });
      } catch (e) {
        errors.push(`du: cannot access ${q(path)}: ${reason(e)}`);
        continue;
      }
      if (info.kind !== "dir") {
        emit(blocksOf(info), path);
        grand += blocksOf(info);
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
        if (!spendWork(ctx)) {
          errors.push(workNotice("du"));
          return { stdout, stderr: errors.join("\n"), exitCode: 1 };
        }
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
            top.total += blocksOf(ci);
            if (o.flags.has("a") && top.depth + 1 <= maxDepth) emit(blocksOf(ci), shown);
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
  manual: {
    synopsis: ["df [-h] [chemin...]"],
    description: [
      "df montre la taille, l'espace utilisé et l'espace libre de chaque système de fichiers. Avec un chemin, il n'affiche que celui qui le contient.",
      "Dans CyberLab, le disque est simulé : sa taille est fixe, l'espace utilisé suit tes fichiers.",
    ],
    options: [["-h", "tailles lisibles : 20G, 392M (aussi --human-readable)."]],
    examples: [
      ["df -h", "l'espace disque de la machine."],
      ["df -h /var/log", "le système de fichiers qui contient /var/log."],
    ],
    notSimulated: "-i (inodes), -T, -t, -x, --output.",
    seeAlso: ["du"],
  },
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
          vfs.checkSlash(p, abs(p), cred);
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
  manual: {
    synopsis: ["tree [-ad] [-L niveau] [dossier...]"],
    description: [
      "tree dessine l'arborescence d'un dossier et de ses sous-dossiers, puis compte les dossiers et les fichiers affichés. Un dossier illisible est marqué [error opening dir].",
    ],
    options: [
      ["-a", "montre aussi les fichiers cachés."],
      ["-d", "seulement les dossiers."],
      ["-L n", "ne descend pas au-delà de n niveaux."],
    ],
    examples: [
      ["tree", "le dossier courant et tout son contenu."],
      ["tree -L 2 /etc", "les deux premiers niveaux de /etc."],
      ["tree -a ~", "ton dossier personnel, fichiers cachés compris."],
    ],
    notSimulated: "-f, -p, -u, -h, -P, -I, les sorties HTML et JSON.",
    seeAlso: ["ls", "find"],
  },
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
        if (!spendWork(ctx)) return { stdout: `${out.join("\n")}\n`, stderr: workNotice("tree"), exitCode: 1 };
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
  manual: {
    synopsis: ["realpath chemin..."],
    description: [
      "realpath affiche le chemin complet et réel d'un fichier : sans .., sans ., et avec les liens symboliques résolus. Le dernier élément peut ne pas exister ; les dossiers avant lui, si.",
    ],
    examples: [
      ["realpath ..", "le chemin complet du dossier parent."],
      ["realpath /etc/alternatives/editor", "où pointe vraiment ce lien ?"],
    ],
    notSimulated: "les options (-e, -m, -s, --relative-to…).",
    seeAlso: ["basename", "dirname", "ln"],
  },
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
        vfs.checkSlash(p, a, cred);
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
  manual: {
    synopsis: ["basename chemin [suffixe]", "basename -a [-s suffixe] chemin..."],
    description: [
      "basename garde seulement le dernier élément d'un chemin (le nom du fichier, sans les dossiers), et retire un suffixe si tu le donnes. Utile dans les boucles et les scripts.",
    ],
    options: [
      ["-a", "traite plusieurs chemins (aussi --multiple)."],
      ["-s suffixe", "retire ce suffixe de chaque nom ; implique -a (aussi --suffix=suffixe)."],
    ],
    examples: [
      ["basename /var/log/auth.log", "affiche auth.log."],
      ["basename /var/log/auth.log .log", "affiche auth."],
      ["basename -s .txt a.txt b.txt", "affiche a puis b."],
    ],
    notSimulated: "-z.",
    seeAlso: ["dirname", "realpath"],
  },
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
  manual: {
    synopsis: ["dirname chemin..."],
    description: [
      "dirname retire le dernier élément d'un chemin et affiche le dossier qui le contient. Un nom sans / donne . (le dossier courant).",
    ],
    examples: [
      ["dirname /var/log/auth.log", "affiche /var/log."],
      ["dirname notes.txt", "affiche . (le dossier courant)."],
    ],
    notSimulated: "-z.",
    seeAlso: ["basename", "realpath"],
  },
  run(ctx) {
    const o = parseOptions("dirname", ctx.argv.slice(1), { flags: "" });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("dirname");
    return { stdout: o.operands.map((p) => `${dirOf(p)}\n`).join(""), exitCode: 0 };
  },
};

export const fileInfoCommands: Command[] = [du, df, tree, realpath, basename, dirname];
