import { canWrite } from "../world/perm";
import { VfsError, type NodeInfo } from "../world/vfs";
import { baseName, fail, finish, join, joinShown, lines, reason, tools } from "./fileutil";
import { fileEvent, missingOperand, parseOptions, q } from "./fs";
import { checkBudget, MAX_FILE_ARGS, spendWork, tooManyArgs, workNotice } from "./limits";
import { applyMode } from "./perm";
import type { Command, CommandContext } from "./types";

/**
 * Commandes qui créent et suppriment des fichiers : `mkdir`, `touch`, `rm`, `rmdir` (`cp`, `mv`, `ln` :
 * `copy.ts`). Contrôles d'accès du système de fichiers (`session.cred`), messages de GNU coreutils,
 * événements de fichiers selon le contrat de `eventLog.ts`.
 */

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
      // `touch x/` (coreutils) : open(O_CREAT) échoue (EISDIR, ignoré), puis utimensat : un fichier
      // donne « cannot touch … Not a directory », un nom absent « setting times of … No such file ».
      if (arg.endsWith("/") && a !== "/" && vfs.stat(a, cred)?.kind !== "dir") {
        const exists = vfs.stat(a, cred) !== null;
        errors.push(exists ? `touch: cannot touch ${q(arg)}: Not a directory` : `touch: setting times of ${q(arg)}: No such file or directory`);
        continue;
      }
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
 * L'entrée de `rm` est-elle le terminal ? Pas dans un tube, avec `<`, ni lancé par `find -exec` : là, comme
 * GNU, `rm` ne pose pas de question.
 */
const onTerminal = (ctx: CommandContext) => ctx.stdinTerminal === true;

/**
 * Supprime un fichier ou un lien. Sans -f et sur le terminal, un fichier protégé en écriture ferait
 * poser une question à `rm` : la confirmation n'est pas simulée, le fichier est laissé.
 */
function removeFile(ctx: CommandContext, a: string, shown: string, info: NodeInfo, force: boolean, errors: string[]): boolean {
  const { vfs, cred } = tools(ctx);
  if (!force && onTerminal(ctx) && cred.uid !== 0 && info.kind === "file" && !canWrite(info, cred)) {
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

/**
 * `rm -r` : contenu puis dossier (post-ordre, sans récursion) ; un dossier dont un élément reste n'est pas
 * retenté. `viaLink` : `lien/` vers un dossier : son contenu est supprimé, puis le dossier ne peut pas
 * l'être par ce nom (« Not a directory », comme rmdir sur un lien). Faux quand le travail de la ligne est épuisé.
 */
function removeTree(ctx: CommandContext, rootAbs: string, rootShown: string, force: boolean, errors: string[], viaLink = false): boolean {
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
  if (!root) return true;
  const stack: Frame[] = [root];
  let steps = 0;
  while (stack.length > 0) {
    if (++steps % 64 === 0) checkBudget(ctx);
    if (!spendWork(ctx)) {
      errors.push(workNotice("rm"));
      return false;
    }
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
    if (top.ok && viaLink && stack.length === 0) {
      errors.push(`rm: cannot remove ${q(top.shown)}: Not a directory`);
    } else if (top.ok) {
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
  return true;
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
        const same = arg === "/" ? "" : " (same as '/')";
        errors.push(`rm: it is dangerous to operate recursively on ${q(arg)}${same}`, "rm: use --no-preserve-root to override this failsafe");
        continue;
      }
      // `x/` désigne un dossier (liens suivis) : un fichier donne « Not a directory ».
      const slash = arg.endsWith("/");
      let info: NodeInfo;
      let viaLink = false;
      try {
        info = vfs.inspect(a, { cred, follow: false });
        if (slash && info.kind === "symlink") {
          viaLink = true;
          info = vfs.inspect(a, { cred, follow: true });
        }
        if (slash && info.kind !== "dir") throw new VfsError("ENOTDIR", a);
      } catch (e) {
        if (force && e instanceof VfsError && e.code === "ENOENT") continue;
        errors.push(`rm: cannot remove ${q(arg)}: ${reason(e)}`);
        continue;
      }
      if (info.kind !== "dir") removeFile(ctx, a, arg, info, force, errors);
      else if (recursive) {
        if (!removeTree(ctx, a, arg, force, errors, viaLink)) break;
      } else if (viaLink) errors.push(`rm: cannot remove ${q(arg)}: Is a directory`);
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

export const fileCommands: Command[] = [mkdir, touch, rm, rmdir];
