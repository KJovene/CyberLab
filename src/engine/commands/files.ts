import { canWrite, S_ISGID, S_ISUID } from "../world/perm";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { fileEvent, missingOperand, parseOptions, q } from "./fs";
import { checkBudget, MAX_FILE_ARGS, tooManyArgs } from "./limits";
import { applyMode } from "./perm";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Commandes qui créent, copient, déplacent et suppriment des fichiers : `mkdir`, `touch`, `rm`, `rmdir`,
 * `cp`, `mv`, `ln -s`. Les contrôles d'accès sont ceux du système de fichiers (identité `session.cred`) ;
 * les messages sont ceux de GNU coreutils. Chaque nœud créé, modifié ou supprimé émet son événement.
 */

const lines = (l: string[]) => l.join("\n");
const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });
const finish = (errors: string[], stdout = ""): CommandResult => ({ stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 });
const join = (dir: string, name: string) => (dir === "/" ? `/${name}` : `${dir}/${name}`);
/** Chemin affiché d'un élément d'un dossier (`d/f`, `d/` + `f` → `d/f`). */
export const joinShown = (dir: string, name: string) => (dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`);

/** Dernier composant d'un chemin écrit (`a/b/` → `b`, `/` → `/`). */
export function baseName(path: string): string {
  const n = path.replace(/\/+$/, "");
  if (n === "") return path === "" ? "" : "/";
  return n.slice(n.lastIndexOf("/") + 1);
}

/** Dossier d'un chemin absolu normalisé. */
const parentOf = (abs: string) => abs.slice(0, abs.lastIndexOf("/")) || "/";

function tools(ctx: CommandContext) {
  const { host, session } = ctx;
  return {
    vfs: host.vfs,
    cred: session.cred,
    abs: (p: string) => host.vfs.resolve(session.cwd, p, session.home),
  };
}

/** Message d'une erreur du VFS, les autres erreurs remontent. */
function reason(e: unknown): string {
  if (!(e instanceof VfsError)) throw e;
  return vfsMessage(e.code);
}

// ———————————————————————————————————————— mkdir

/** Préfixes d'un chemin écrit : `a/b/c` → `a`, `a/b`, `a/b/c` ; `/x/y` → `/x`, `/x/y`. */
function prefixes(path: string): string[] {
  const out: string[] = [];
  let cur = path.startsWith("/") ? "/" : "";
  for (const seg of path.split("/").filter(Boolean)) {
    cur = cur === "" ? seg : joinShown(cur, seg);
    out.push(cur);
  }
  return out;
}

const mkdir: Command = {
  name: "mkdir",
  summary: "Crée des dossiers.",
  manual: lines([
    "mkdir [-p] [-m mode] dossier...",
    "",
    "À quoi ça sert : créer un ou plusieurs dossiers.",
    "",
    "Options :",
    "  -p        crée aussi les dossiers parents manquants, sans erreur si le dossier existe déjà",
    "            Exemple : mkdir -p projet/src/tests",
    "  -m mode   droits du dossier créé (comme chmod), au lieu de 777 moins l'umask",
    "            Exemple : mkdir -m 700 secret",
    "",
    "Erreur fréquente : « File exists » (le nom est déjà pris) ou « No such file or directory »",
    "(le dossier parent n'existe pas : ajoute -p).",
  ]),
  run(ctx) {
    const o = parseOptions("mkdir", ctx.argv.slice(1), { flags: "p", valued: "m", long: { "--parents": "p", "--mode=": "m" } });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("mkdir");
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("mkdir");
    const { vfs, cred, abs } = tools(ctx);
    const umask = ctx.session.umask;
    let mode = 0o777 & ~umask;
    const spec = o.values.get("m");
    if (spec !== undefined) {
      const m = applyMode(spec, 0o777, true, umask);
      if (m === null) return fail(`mkdir: invalid mode ${q(spec)}`);
      mode = m;
    }
    // Comme GNU : les parents créés par -p ont les droits par défaut, plus u+wx.
    const parentMode = (0o777 & ~umask) | 0o300;
    const errors: string[] = [];
    const create = (shown: string, m: number): boolean => {
      const a = abs(shown);
      try {
        vfs.mkdir(a, { cred, mode: m });
      } catch (e) {
        errors.push(`mkdir: cannot create directory ${q(shown)}: ${reason(e)}`);
        return false;
      }
      fileEvent(ctx, "file_created", a);
      return true;
    };
    for (const arg of o.operands) {
      checkBudget(ctx);
      if (!o.flags.has("p")) {
        create(arg, mode);
        continue;
      }
      const steps = prefixes(arg);
      for (let i = 0; i < steps.length; i++) {
        const last = i === steps.length - 1;
        const info = vfs.stat(abs(steps[i]), cred);
        if (info?.kind === "dir") continue;
        if (info) {
          errors.push(`mkdir: cannot create directory ${q(steps[i])}: ${last ? "File exists" : "Not a directory"}`);
          break;
        }
        if (!create(steps[i], last ? mode : parentMode)) break;
      }
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— touch

const touch: Command = {
  name: "touch",
  summary: "Crée un fichier vide ou met à jour sa date de modification.",
  manual: lines([
    "touch [-c] fichier...",
    "",
    "À quoi ça sert : créer un fichier vide s'il n'existe pas, sinon mettre sa date de modification",
    "à maintenant (l'heure du monde simulé).",
    "",
    "Options :",
    "  -c  ne crée pas le fichier s'il n'existe pas",
    "",
    "Exemples :",
    "  touch notes.txt            crée notes.txt (vide)",
    "  touch log-$(date +%s)      crée un fichier dont le nom contient la date",
    "",
    "Il faut le droit d'écriture sur le dossier pour créer un fichier (sinon « Permission denied »).",
  ]),
  run(ctx) {
    const o = parseOptions("touch", ctx.argv.slice(1), { flags: "c", long: { "--no-create": "c" } });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("touch", "file operand");
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("touch");
    const { vfs, cred, abs } = tools(ctx);
    const mode = 0o666 & ~ctx.session.umask;
    const errors: string[] = [];
    for (const arg of o.operands) {
      checkBudget(ctx);
      const a = abs(arg);
      if (o.flags.has("c") && vfs.stat(a, cred) === null) continue;
      try {
        const created = vfs.touch(a, { cred, mode });
        if (vfs.stat(a, cred)?.device === undefined) fileEvent(ctx, created ? "file_created" : "file_modified", a);
      } catch (e) {
        errors.push(`touch: cannot touch ${q(arg)}: ${reason(e)}`);
      }
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— rm, rmdir

/**
 * Supprime un fichier ou un lien. Sans -f, un fichier protégé en écriture ferait poser une question à
 * `rm` : la confirmation n'est pas simulée, le fichier est laissé.
 */
function removeFile(ctx: CommandContext, a: string, shown: string, info: NodeInfo, force: boolean, errors: string[]): boolean {
  const { vfs, cred } = tools(ctx);
  if (!force && cred.uid !== 0 && info.kind === "file" && !canWrite(info, cred)) {
    const what = info.device ? "character special file" : info.size === 0 ? "regular empty file" : "regular file";
    errors.push(
      `rm: (CyberLab) ${q(shown)} est protégé en écriture : rm demanderait « rm: remove write-protected ${what} ${q(shown)}? », ` +
        "confirmation non simulée. Ajoute -f (rm -f) pour le supprimer sans question.",
    );
    return false;
  }
  try {
    vfs.remove(a, cred);
  } catch (e) {
    errors.push(`rm: cannot remove ${q(shown)}: ${reason(e)}`);
    return false;
  }
  fileEvent(ctx, "file_deleted", a);
  return true;
}

/** `rm -r` : contenu puis dossier (post-ordre, sans récursion) ; un dossier dont un élément reste n'est pas retenté. */
function removeTree(ctx: CommandContext, rootAbs: string, rootShown: string, force: boolean, errors: string[]): void {
  const { vfs, cred } = tools(ctx);
  type Frame = { abs: string; shown: string; names: string[]; i: number; ok: boolean };
  const open = (a: string, shown: string): Frame | null => {
    try {
      return { abs: a, shown, names: vfs.list(a, cred), i: 0, ok: true };
    } catch (e) {
      errors.push(`rm: cannot remove ${q(shown)}: ${reason(e)}`);
      return null;
    }
  };
  const root = open(rootAbs, rootShown);
  if (!root) return;
  const stack: Frame[] = [root];
  let steps = 0;
  while (stack.length > 0) {
    if (++steps % 64 === 0) checkBudget(ctx);
    const top = stack[stack.length - 1];
    if (top.i < top.names.length) {
      const name = top.names[top.i++];
      const a = join(top.abs, name);
      const shown = joinShown(top.shown, name);
      let info: NodeInfo;
      try {
        info = vfs.inspect(a, { cred, follow: false });
      } catch (e) {
        errors.push(`rm: cannot remove ${q(shown)}: ${reason(e)}`);
        top.ok = false;
        continue;
      }
      if (info.kind === "dir") {
        const frame = open(a, shown);
        if (frame) stack.push(frame);
        else top.ok = false;
      } else if (!removeFile(ctx, a, shown, info, force, errors)) top.ok = false;
      continue;
    }
    stack.pop();
    if (top.ok) {
      try {
        vfs.rmdir(top.abs, cred);
        fileEvent(ctx, "file_deleted", top.abs);
      } catch (e) {
        errors.push(`rm: cannot remove ${q(top.shown)}: ${reason(e)}`);
        top.ok = false;
      }
    }
    if (!top.ok && stack.length > 0) stack[stack.length - 1].ok = false;
  }
}

const rm: Command = {
  name: "rm",
  summary: "Supprime des fichiers (et des dossiers avec -r).",
  manual: lines([
    "rm [-rf] [-d] fichier...",
    "",
    "À quoi ça sert : supprimer des fichiers. Attention : il n'y a pas de corbeille.",
    "",
    "Options :",
    "  -r  supprime un dossier et tout son contenu (aussi -R)",
    "      Exemple : rm -r vieux-projet",
    "  -f  ne signale pas les fichiers absents et ne demande rien",
    "  -d  supprime un dossier vide",
    "",
    "Sans -r, rm refuse un dossier : « Is a directory ». Dans /tmp (dossier « sticky »), tu ne peux",
    "supprimer que tes propres fichiers. L'option -i (confirmation) n'est pas simulée.",
  ]),
  run(ctx) {
    const o = parseOptions("rm", ctx.argv.slice(1), {
      flags: "rRfd",
      long: { "--recursive": "r", "--force": "f", "--dir": "d" },
    });
    if ("exitCode" in o) return o;
    const force = o.flags.has("f");
    const recursive = o.flags.has("r") || o.flags.has("R");
    if (o.operands.length === 0) return force ? { stdout: "", exitCode: 0 } : missingOperand("rm");
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("rm");
    const { vfs, cred, abs } = tools(ctx);
    const errors: string[] = [];
    for (const arg of o.operands) {
      checkBudget(ctx);
      const base = baseName(arg);
      if (recursive && (base === "." || base === "..")) {
        errors.push(`rm: refusing to remove '.' or '..' directory: skipping ${q(arg)}`);
        continue;
      }
      const a = abs(arg);
      if (recursive && a === "/") {
        errors.push("rm: it is dangerous to operate recursively on '/'", "rm: use --no-preserve-root to override this failsafe");
        continue;
      }
      let info: NodeInfo;
      try {
        info = vfs.inspect(a, { cred, follow: false });
      } catch (e) {
        if (force && e instanceof VfsError && e.code === "ENOENT") continue;
        errors.push(`rm: cannot remove ${q(arg)}: ${reason(e)}`);
        continue;
      }
      if (info.kind !== "dir") removeFile(ctx, a, arg, info, force, errors);
      else if (recursive) removeTree(ctx, a, arg, force, errors);
      else if (o.flags.has("d")) {
        try {
          vfs.rmdir(a, cred);
          fileEvent(ctx, "file_deleted", a);
        } catch (e) {
          errors.push(`rm: cannot remove ${q(arg)}: ${reason(e)}`);
        }
      } else errors.push(`rm: cannot remove ${q(arg)}: Is a directory`);
    }
    return finish(errors);
  },
};

const rmdir: Command = {
  name: "rmdir",
  summary: "Supprime des dossiers vides.",
  manual: lines([
    "rmdir [-p] dossier...",
    "",
    "À quoi ça sert : supprimer un dossier VIDE (sinon : « Directory not empty » ; utilise alors rm -r).",
    "",
    "Options :",
    "  -p  supprime aussi les dossiers parents devenus vides",
    "      Exemple : rmdir -p a/b/c   supprime a/b/c, puis a/b, puis a",
  ]),
  run(ctx) {
    const o = parseOptions("rmdir", ctx.argv.slice(1), { flags: "p", long: { "--parents": "p" } });
    if ("exitCode" in o) return o;
    if (o.operands.length === 0) return missingOperand("rmdir");
    if (o.operands.length > MAX_FILE_ARGS) return tooManyArgs("rmdir");
    const { vfs, cred, abs } = tools(ctx);
    const errors: string[] = [];
    const remove = (shown: string, parent: boolean): boolean => {
      const base = baseName(shown);
      try {
        // Comme Linux : rmdir(".") est invalide, rmdir("..") n'est jamais vide.
        if (base === ".") throw new VfsError("EINVAL", shown);
        if (base === "..") throw new VfsError("ENOTEMPTY", shown);
        const a = abs(shown);
        vfs.rmdir(a, cred);
        fileEvent(ctx, "file_deleted", a);
        return true;
      } catch (e) {
        errors.push(`rmdir: failed to remove ${parent ? "directory " : ""}${q(shown)}: ${reason(e)}`);
        return false;
      }
    };
    for (const arg of o.operands) {
      checkBudget(ctx);
      if (!remove(arg, false) || !o.flags.has("p")) continue;
      let cur = arg.replace(/\/+$/, "");
      for (;;) {
        const slash = cur.lastIndexOf("/");
        if (slash <= 0) break;
        cur = cur.slice(0, slash).replace(/\/+$/, "");
        if (cur === "" || !remove(cur, true)) break;
      }
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— cp

interface CopyJob {
  src: string;
  srcShown: string;
  dst: string;
  dstShown: string;
  info: NodeInfo;
}

/** Copie d'un nœud (et, pour un dossier, de son contenu ; sans récursion). */
function copyTree(ctx: CommandContext, first: CopyJob, preserve: boolean, errors: string[]): void {
  const { vfs, cred } = tools(ctx);
  const root = cred.uid === 0;
  const umask = ctx.session.umask;
  /** Droits de la copie : ceux de la source moins l'umask, ou tels quels avec -p (bits spéciaux si même propriétaire). */
  const modeOf = (info: NodeInfo) => {
    if (!preserve) return info.mode & 0o777 & ~umask;
    return root || info.owner === cred.uid ? info.mode & 0o7777 : info.mode & 0o7777 & ~(S_ISUID | S_ISGID);
  };
  const keep = (dst: string, dstShown: string, info: NodeInfo) => {
    try {
      vfs.utime(dst, info.mtime, cred);
      if (root) vfs.chown(dst, info.owner, info.group, cred);
      vfs.chmod(dst, modeOf(info), cred);
    } catch (e) {
      errors.push(`cp: preserving times for ${q(dstShown)}: ${reason(e)}`);
    }
  };
  type Step = { job: CopyJob } | { done: CopyJob; mode: number };
  const stack: Step[] = [{ job: first }];
  let steps = 0;
  while (stack.length > 0) {
    if (++steps % 32 === 0) checkBudget(ctx);
    const step = stack.pop()!;
    if ("done" in step) {
      // Dossier terminé : droits définitifs (il était ouvert en u+rwx pendant la copie), date avec -p.
      try {
        vfs.chmod(step.done.dst, step.mode, cred);
      } catch (e) {
        reason(e);
      }
      if (preserve) keep(step.done.dst, step.done.dstShown, step.done.info);
      continue;
    }
    const { src, srcShown, dst, dstShown, info } = step.job;
    const target = vfs.lstat(dst, cred);
    const targetDir = vfs.stat(dst, cred)?.kind === "dir";
    if (info.kind === "symlink") {
      if (targetDir) {
        errors.push(`cp: cannot overwrite directory ${q(dstShown)} with non-directory`);
        continue;
      }
      try {
        if (target) vfs.remove(dst, cred);
        vfs.symlink(info.target ?? "", dst, cred);
        fileEvent(ctx, "file_created", dst);
      } catch (e) {
        errors.push(`cp: cannot create symbolic link ${q(dstShown)}: ${reason(e)}`);
      }
      continue;
    }
    if (info.kind === "file") {
      if (targetDir) {
        errors.push(`cp: cannot overwrite directory ${q(dstShown)} with non-directory`);
        continue;
      }
      let content: string;
      try {
        content = vfs.read(src, cred);
      } catch (e) {
        errors.push(`cp: cannot open ${q(srcShown)} for reading: ${reason(e)}`);
        continue;
      }
      const existed = vfs.stat(dst, cred) !== null;
      try {
        vfs.write(dst, content, { cred, mode: modeOf(info) });
      } catch (e) {
        if (e instanceof VfsError && e.code === "ENOSPC") errors.push(`cp: error writing ${q(dstShown)}: ${vfsMessage(e.code)}`);
        else errors.push(`cp: cannot create regular file ${q(dstShown)}: ${reason(e)}`);
        continue;
      }
      fileEvent(ctx, existed ? "file_modified" : "file_created", dst);
      if (preserve) keep(dst, dstShown, info);
      continue;
    }
    // Dossier : créé d'abord (comme GNU), puis son contenu.
    if (target && !targetDir) {
      errors.push(`cp: cannot overwrite non-directory ${q(dstShown)} with directory ${q(srcShown)}`);
      continue;
    }
    if (!target) {
      try {
        vfs.mkdir(dst, { cred, mode: modeOf(info) | 0o700 });
      } catch (e) {
        errors.push(`cp: cannot create directory ${q(dstShown)}: ${reason(e)}`);
        continue;
      }
      fileEvent(ctx, "file_created", dst);
      stack.push({ done: step.job, mode: modeOf(info) });
    } else if (preserve) stack.push({ done: step.job, mode: modeOf(info) });
    let names: string[];
    try {
      names = vfs.list(src, cred);
    } catch (e) {
      errors.push(`cp: cannot access ${q(srcShown)}: ${reason(e)}`);
      continue;
    }
    for (const name of [...names].reverse()) {
      const childSrc = join(src, name);
      let childInfo: NodeInfo;
      try {
        childInfo = vfs.inspect(childSrc, { cred, follow: false });
      } catch (e) {
        errors.push(`cp: cannot stat ${q(joinShown(srcShown, name))}: ${reason(e)}`);
        continue;
      }
      stack.push({ job: { src: childSrc, srcShown: joinShown(srcShown, name), dst: join(dst, name), dstShown: joinShown(dstShown, name), info: childInfo } });
    }
  }
}

/** Opérandes de `cp`/`mv` : sources et destination (un dossier existant reçoit les sources par leur nom). */
function targets(tool: "cp" | "mv", ctx: CommandContext, operands: string[]): { dest: string; destAbs: string; intoDir: boolean } | CommandResult {
  if (operands.length === 0) return missingOperand(tool, "file operand");
  if (operands.length === 1) return fail(`${tool}: missing destination file operand after ${q(operands[0])}\nTry '${tool} --help' for more information.`);
  if (operands.length > MAX_FILE_ARGS) return tooManyArgs(tool);
  const { vfs, cred, abs } = tools(ctx);
  const dest = operands[operands.length - 1];
  const destAbs = abs(dest);
  const intoDir = vfs.stat(destAbs, cred)?.kind === "dir";
  if (operands.length > 2 && !intoDir) return fail(`${tool}: target ${q(dest)} is not a directory`);
  return { dest, destAbs, intoDir };
}

/** Le dossier réel `dst` est-il `src` ou dans son sous-arbre ? (`dst` peut ne pas exister encore) */
function insideOf(ctx: CommandContext, src: string, dst: string): boolean {
  const { vfs, cred } = tools(ctx);
  let srcReal: string;
  let dstReal: string;
  try {
    srcReal = vfs.realpath(src, cred);
    dstReal = join(vfs.realpath(parentOf(dst), cred), dst.slice(dst.lastIndexOf("/") + 1));
  } catch (e) {
    reason(e);
    return false;
  }
  return dstReal === srcReal || dstReal.startsWith(srcReal === "/" ? "/" : `${srcReal}/`);
}

const cp: Command = {
  name: "cp",
  summary: "Copie des fichiers et des dossiers.",
  manual: lines([
    "cp [-r] [-p] source destination",
    "cp [-r] [-p] source... dossier",
    "",
    "À quoi ça sert : copier un fichier (ou un dossier avec -r) vers un nouveau nom ou dans un dossier.",
    "",
    "Options :",
    "  -r  copie un dossier et tout son contenu (aussi -R)",
    "      Exemple : cp -r notes sauvegarde",
    "  -p  garde les droits et la date de modification de la source",
    "  -a  archive : comme -r et -p",
    "",
    "Il faut pouvoir lire la source : un fichier protégé donne « cannot open … for reading ».",
    "Sans -p, la copie t'appartient et prend les droits de la source moins ton umask.",
  ]),
  run(ctx) {
    const o = parseOptions("cp", ctx.argv.slice(1), {
      flags: "rRpaf",
      long: { "--recursive": "r", "--archive": "a", "--force": "f", "--preserve": "p" },
    });
    if ("exitCode" in o) return o;
    const t = targets("cp", ctx, o.operands);
    if ("exitCode" in t) return t;
    const recursive = o.flags.has("r") || o.flags.has("R") || o.flags.has("a");
    const preserve = o.flags.has("p") || o.flags.has("a");
    const { vfs, cred, abs } = tools(ctx);
    const errors: string[] = [];
    for (const src of o.operands.slice(0, -1)) {
      checkBudget(ctx);
      const srcAbs = abs(src);
      let info: NodeInfo;
      try {
        // Avec -r, un lien est copié comme un lien ; sans -r, cp copie ce qu'il désigne.
        info = vfs.inspect(srcAbs, { cred, follow: !recursive });
      } catch (e) {
        errors.push(`cp: cannot stat ${q(src)}: ${reason(e)}`);
        continue;
      }
      if (info.kind === "dir" && !recursive) {
        errors.push(`cp: -r not specified; omitting directory ${q(src)}`);
        continue;
      }
      const dst = t.intoDir ? join(t.destAbs, baseName(srcAbs)) : t.destAbs;
      const dstShown = t.intoDir ? joinShown(t.dest, baseName(src)) : t.dest;
      const same = vfs.stat(dst, cred);
      const followed = vfs.stat(srcAbs, cred);
      if (same && followed && same.ino === followed.ino && info.kind !== "dir") {
        errors.push(`cp: ${q(src)} and ${q(dstShown)} are the same file`);
        continue;
      }
      if (info.kind === "dir" && insideOf(ctx, srcAbs, dst)) {
        errors.push(`cp: cannot copy a directory, ${q(src)}, into itself, ${q(dstShown)}`);
        continue;
      }
      copyTree(ctx, { src: srcAbs, srcShown: src, dst, dstShown, info }, preserve, errors);
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— mv

const mv: Command = {
  name: "mv",
  summary: "Déplace ou renomme des fichiers et des dossiers.",
  manual: lines([
    "mv source destination",
    "mv source... dossier",
    "",
    "À quoi ça sert : renommer un fichier ou un dossier, ou le déplacer dans un autre dossier.",
    "",
    "Exemples :",
    "  mv brouillon.txt rapport.txt    renomme",
    "  mv rapport.txt archives/        déplace dans le dossier archives",
    "",
    "Il faut le droit d'écriture sur le dossier de départ et sur celui d'arrivée.",
    "Un dossier ne peut pas aller dans un de ses propres sous-dossiers.",
    "L'option -f est acceptée ; -i (confirmation) n'est pas simulée.",
  ]),
  run(ctx) {
    const o = parseOptions("mv", ctx.argv.slice(1), { flags: "f", long: { "--force": "f" } });
    if ("exitCode" in o) return o;
    const t = targets("mv", ctx, o.operands);
    if ("exitCode" in t) return t;
    const { vfs, cred, abs } = tools(ctx);
    const errors: string[] = [];
    for (const src of o.operands.slice(0, -1)) {
      checkBudget(ctx);
      const srcAbs = abs(src);
      let info: NodeInfo;
      try {
        info = vfs.inspect(srcAbs, { cred, follow: false });
      } catch (e) {
        errors.push(`mv: cannot stat ${q(src)}: ${reason(e)}`);
        continue;
      }
      const dst = t.intoDir ? join(t.destAbs, baseName(srcAbs)) : t.destAbs;
      const dstShown = t.intoDir ? joinShown(t.dest, baseName(src)) : t.dest;
      const target = vfs.lstat(dst, cred);
      if (target && target.ino === info.ino) {
        errors.push(`mv: ${q(src)} and ${q(dstShown)} are the same file`);
        continue;
      }
      if (target && info.kind === "dir" && target.kind !== "dir") {
        errors.push(`mv: cannot overwrite non-directory ${q(dstShown)} with directory ${q(src)}`);
        continue;
      }
      if (target && info.kind !== "dir" && target.kind === "dir") {
        errors.push(`mv: cannot overwrite directory ${q(dstShown)} with non-directory`);
        continue;
      }
      try {
        vfs.rename(srcAbs, dst, cred);
      } catch (e) {
        if (e instanceof VfsError && e.code === "EINVAL") errors.push(`mv: cannot move ${q(src)} to a subdirectory of itself, ${q(dstShown)}`);
        else errors.push(`mv: cannot move ${q(src)} to ${q(dstShown)}: ${reason(e)}`);
        continue;
      }
      fileEvent(ctx, "file_deleted", srcAbs);
      fileEvent(ctx, "file_created", dst);
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— ln

const ln: Command = {
  name: "ln",
  summary: "Crée des liens symboliques (ln -s).",
  manual: lines([
    "ln -s cible [nom-du-lien]",
    "ln -s cible... dossier",
    "",
    "À quoi ça sert : créer un lien symbolique, un raccourci vers un autre fichier ou dossier.",
    "Le lien contient seulement le chemin de la cible ; ls -l l'affiche « lien -> cible ».",
    "",
    "Options :",
    "  -s  lien symbolique (obligatoire dans CyberLab)",
    "  -f  remplace un fichier ou un lien qui porte déjà ce nom",
    "",
    "Exemples :",
    "  ln -s /var/log/auth.log journal   crée journal -> /var/log/auth.log",
    "  ln -sf config.v2 config            remplace le lien config (s'il ne pointe pas vers un dossier)",
    "",
    "Les liens physiques (ln sans -s) ne sont pas simulés.",
  ]),
  run(ctx) {
    const o = parseOptions("ln", ctx.argv.slice(1), { flags: "sf", long: { "--symbolic": "s", "--force": "f" } });
    if ("exitCode" in o) return o;
    if (!o.flags.has("s")) return fail("ln: (CyberLab) les liens physiques (ln sans -s) ne sont pas simulés : utilise « ln -s cible lien ».");
    const ops = o.operands;
    if (ops.length === 0) return missingOperand("ln", "file operand");
    if (ops.length > MAX_FILE_ARGS) return tooManyArgs("ln");
    const { vfs, cred, abs } = tools(ctx);
    let dest: string;
    let sources: string[];
    let intoDir: boolean;
    if (ops.length === 1) {
      dest = ".";
      sources = ops;
      intoDir = true;
    } else {
      dest = ops[ops.length - 1];
      sources = ops.slice(0, -1);
      intoDir = vfs.stat(abs(dest), cred)?.kind === "dir";
      if (sources.length > 1 && !intoDir) return fail(`ln: target ${q(dest)} is not a directory`);
    }
    const errors: string[] = [];
    for (const target of sources) {
      checkBudget(ctx);
      const linkShown = intoDir ? (ops.length === 1 ? baseName(target) : joinShown(dest, baseName(target))) : dest;
      const link = abs(linkShown);
      if (o.flags.has("f")) {
        const existing = vfs.lstat(link, cred);
        if (existing?.kind === "dir") {
          errors.push(`ln: ${q(linkShown)}: cannot overwrite directory`);
          continue;
        }
        if (existing) {
          try {
            vfs.remove(link, cred);
            fileEvent(ctx, "file_deleted", link);
          } catch (e) {
            errors.push(`ln: cannot remove ${q(linkShown)}: ${reason(e)}`);
            continue;
          }
        }
      }
      try {
        vfs.symlink(target, link, cred);
      } catch (e) {
        errors.push(`ln: failed to create symbolic link ${q(linkShown)}: ${reason(e)}`);
        continue;
      }
      fileEvent(ctx, "file_created", link);
    }
    return finish(errors);
  },
};

export const fileCommands: Command[] = [mkdir, touch, rm, rmdir, cp, mv, ln];
