import { S_ISGID, S_ISUID } from "../world/perm";
import { MAX_NODES, VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { baseName, fail, finish, isDevice, join, joinShown, parentOf, reason, slashError, tools } from "./fileutil";
import { fileEvent, missingOperand, parseOptions, q } from "./fs";
import { checkBudget, MAX_FILE_ARGS, spendWork, tooManyArgs, workNotice } from "./limits";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * `cp`, `mv` et `ln -s` : messages de GNU coreutils, droits du système de fichiers (`session.cred`),
 * événements de fichiers selon le contrat de `eventLog.ts` (un par nœud, cible remplacée = modifiée).
 */

// ———————————————————————————————————————— cp

interface CopyJob {
  src: string;
  srcShown: string;
  dst: string;
  dstShown: string;
  info: NodeInfo;
}

/** Copie d'un nœud (et, pour un dossier, de son contenu ; sans récursion, travail de la ligne compté). */
function copyTree(ctx: CommandContext, first: CopyJob, preserve: boolean, errors: string[]): boolean {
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
    if (!spendWork(ctx)) {
      errors.push(workNotice("cp"));
      return false;
    }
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
    const followed = vfs.stat(dst, cred);
    const targetDir = followed?.kind === "dir";
    if (info.kind === "symlink") {
      if (targetDir) {
        errors.push(`cp: cannot overwrite directory ${q(dstShown)} with non-directory`);
        continue;
      }
      try {
        if (target) vfs.remove(dst, cred);
        vfs.symlink(info.target ?? "", dst, cred);
        fileEvent(ctx, target ? "file_modified" : "file_created", dst);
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
      if (target?.kind === "symlink" && !followed) {
        errors.push(`cp: not writing through dangling symlink ${q(dstShown)}`);
        continue;
      }
      let content: string;
      try {
        content = vfs.read(src, cred);
      } catch (e) {
        errors.push(`cp: cannot open ${q(srcShown)} for reading: ${reason(e)}`);
        continue;
      }
      try {
        vfs.write(dst, content, { cred, mode: modeOf(info) });
      } catch (e) {
        // Plus de place pour le contenu : « error writing » ; plus de nœud libre (P7-R6) : la création échoue.
        const noNode = !followed && vfs.nodeCount() >= MAX_NODES;
        if (e instanceof VfsError && e.code === "ENOSPC" && !noNode) errors.push(`cp: error writing ${q(dstShown)}: ${vfsMessage(e.code)}`);
        else errors.push(`cp: cannot create regular file ${q(dstShown)}: ${reason(e)}`);
        continue;
      }
      // Comme cp : la source n'est lue qu'une fois la destination ouverte.
      if (!info.device) ctx.events.emit({ type: "file_read", host: ctx.host.ip, path: src });
      if (!isDevice(ctx, dst)) {
        fileEvent(ctx, followed ? "file_modified" : "file_created", dst);
        // La copie elle-même : les missions savent ainsi qu'une lecture faite par cp n'est qu'une copie.
        if (!info.device) ctx.events.emit({ type: "file_copied", host: ctx.host.ip, from: src, to: dst });
      }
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
  return true;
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

/** Source de `cp`/`mv` écrite avec un `/` final qui ne désigne pas un dossier : « cannot stat … ». */
function sourceSlash(tool: "cp" | "mv", ctx: CommandContext, src: string, srcAbs: string): string | null {
  const code = slashError(ctx, src, srcAbs);
  return code === null ? null : `${tool}: cannot stat ${q(src)}: ${vfsMessage(code)}`;
}

const cp: Command = {
  name: "cp",
  summary: "Copie des fichiers et des dossiers.",
  manual: {
    synopsis: ["cp [-rpaf] source destination", "cp [-rpaf] source... dossier"],
    description: [
      "cp copie un fichier vers un nouveau nom, ou plusieurs fichiers dans un dossier. Avec -r, il copie aussi un dossier et tout son contenu.",
      "Il faut pouvoir lire la source : un fichier protégé donne « cannot open … for reading ». Sans -p, la copie t'appartient et prend les droits de la source moins ton umask. Une destination terminée par / doit être un dossier existant.",
    ],
    options: [
      ["-r", "copie un dossier et son contenu (aussi -R, --recursive)."],
      ["-p", "garde les droits et la date de modification de la source (aussi --preserve)."],
      ["-a", "archive : comme -r et -p (aussi --archive)."],
      ["-f", "remplace une destination qu'on ne peut pas ouvrir (aussi --force)."],
    ],
    examples: [
      ["cp /etc/hosts hosts.bak", "garde une copie avant de modifier."],
      ["cp -r notes sauvegarde", "copie tout le dossier notes."],
      ["cp -p /etc/passwd /tmp/", "copie dans /tmp en gardant droits et date."],
    ],
    notSimulated: "-i (confirmation), -u, -v, -l, -s, --backup.",
    seeAlso: ["mv", "ln", "umask"],
  },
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
      const badSource = sourceSlash("cp", ctx, src, srcAbs);
      if (badSource) {
        errors.push(badSource);
        continue;
      }
      let info: NodeInfo;
      try {
        // Avec -r, un lien est copié comme un lien ; sans -r (ou écrit `lien/`), cp copie ce qu'il désigne.
        info = vfs.inspect(srcAbs, { cred, follow: !recursive || src.endsWith("/") });
      } catch (e) {
        errors.push(`cp: cannot stat ${q(src)}: ${reason(e)}`);
        continue;
      }
      if (info.kind === "dir" && !recursive) {
        errors.push(`cp: -r not specified; omitting directory ${q(src)}`);
        continue;
      }
      // `cp f absent/` : une destination finie par / doit être un dossier (un dossier copié, lui, la crée).
      if (!t.intoDir && info.kind !== "dir" && t.dest.endsWith("/")) {
        errors.push(`cp: cannot create regular file ${q(t.dest)}: Not a directory`);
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
      if (!copyTree(ctx, { src: srcAbs, srcShown: src, dst, dstShown, info }, preserve, errors)) break;
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— mv

const mv: Command = {
  name: "mv",
  summary: "Déplace ou renomme des fichiers et des dossiers.",
  manual: {
    synopsis: ["mv [-f] source destination", "mv [-f] source... dossier"],
    description: [
      "mv renomme un fichier ou un dossier, ou le déplace dans un autre dossier. Il faut le droit d'écriture sur le dossier de départ et sur celui d'arrivée.",
      "Un dossier ne peut pas aller dans un de ses propres sous-dossiers.",
    ],
    options: [["-f", "remplace la destination sans rien demander (aussi --force)."]],
    examples: [
      ["mv brouillon.txt rapport.txt", "renomme le fichier."],
      ["mv rapport.txt archives/", "le déplace dans le dossier archives."],
    ],
    notSimulated: "-i (confirmation), -n, -u, -v, --backup.",
    seeAlso: ["cp", "rm"],
  },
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
      const badSource = sourceSlash("mv", ctx, src, srcAbs);
      if (badSource) {
        errors.push(badSource);
        continue;
      }
      let info: NodeInfo;
      try {
        info = vfs.inspect(srcAbs, { cred, follow: false });
      } catch (e) {
        errors.push(`mv: cannot stat ${q(src)}: ${reason(e)}`);
        continue;
      }
      const dst = t.intoDir ? join(t.destAbs, baseName(srcAbs)) : t.destAbs;
      const dstShown = t.intoDir ? joinShown(t.dest, baseName(src)) : t.dest;
      // Comme rename(2) : `lien/` (un lien vers un dossier) ou une destination `x/` pour un non-dossier.
      if ((src.endsWith("/") && info.kind === "symlink") || (!t.intoDir && info.kind !== "dir" && t.dest.endsWith("/"))) {
        errors.push(`mv: cannot move ${q(src)} to ${q(dstShown)}: Not a directory`);
        continue;
      }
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
      // Chemins du sous-arbre déplacé (un événement par nœud), avant le déplacement.
      const moved = info.kind === "dir" ? vfs.tree(srcAbs) : [srcAbs];
      if (!spendWork(ctx, moved.length)) {
        errors.push(workNotice("mv"));
        break;
      }
      try {
        vfs.rename(srcAbs, dst, cred);
      } catch (e) {
        if (e instanceof VfsError && e.code === "EINVAL") errors.push(`mv: cannot move ${q(src)} to a subdirectory of itself, ${q(dstShown)}`);
        else errors.push(`mv: cannot move ${q(src)} to ${q(dstShown)}: ${reason(e)}`);
        continue;
      }
      for (let i = moved.length - 1; i >= 0; i--) fileEvent(ctx, "file_deleted", moved[i]);
      moved.forEach((old, i) => fileEvent(ctx, i === 0 && target ? "file_modified" : "file_created", dst + old.slice(srcAbs.length)));
    }
    return finish(errors);
  },
};

// ———————————————————————————————————————— ln

const ln: Command = {
  name: "ln",
  summary: "Crée des liens symboliques (ln -s).",
  manual: {
    synopsis: ["ln -s [-f] cible [nom-du-lien]", "ln -s [-f] cible... dossier"],
    description: [
      "ln -s crée un lien symbolique : un raccourci qui contient seulement le chemin d'un autre fichier ou dossier. ls -l l'affiche sous la forme « lien -> cible ».",
      "Le lien ne donne aucun droit en plus : ouvrir le lien, c'est ouvrir la cible, avec ses propres droits.",
    ],
    options: [
      ["-s", "lien symbolique (obligatoire dans CyberLab ; aussi --symbolic)."],
      ["-f", "remplace un fichier ou un lien qui porte déjà ce nom (aussi --force)."],
    ],
    examples: [
      ["ln -s /var/log/auth.log journal", "crée journal -> /var/log/auth.log."],
      ["ln -sf /etc/hosts lien", "remplace le lien lien s'il existe déjà."],
    ],
    notSimulated: "les liens physiques (ln sans -s), -n, -r, -v.",
    seeAlso: ["ls", "realpath"],
  },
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
      // symlink(2) sur « x/ » : nom absent → ENOENT ; nom existant → EEXIST (et unlink, avec -f, ENOTDIR).
      if (!intoDir && dest.endsWith("/")) {
        const exists = vfs.lstat(link, cred) !== null;
        if (!exists) errors.push(`ln: failed to create symbolic link ${q(linkShown)}: No such file or directory`);
        else if (o.flags.has("f")) errors.push(`ln: cannot remove ${q(linkShown)}: Not a directory`);
        else errors.push(`ln: failed to create symbolic link ${q(linkShown)}: File exists`);
        continue;
      }
      let replaced = false;
      if (o.flags.has("f")) {
        const existing = vfs.lstat(link, cred);
        if (existing?.kind === "dir") {
          errors.push(`ln: ${q(linkShown)}: cannot overwrite directory`);
          continue;
        }
        if (existing) {
          try {
            vfs.remove(link, cred);
            replaced = true;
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
        if (replaced) fileEvent(ctx, "file_deleted", link);
        continue;
      }
      fileEvent(ctx, replaced ? "file_modified" : "file_created", link);
    }
    return finish(errors);
  },
};

export const copyCommands: Command[] = [cp, mv, ln];
