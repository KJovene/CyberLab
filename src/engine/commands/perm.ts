import { ReplayBudgetError, ShellClosed, UnboundShellError } from "../shell/budget";
import { programAt, SHELL_ONLY } from "./programs";
import { LimitExceeded } from "../shell/limits";
import { indirectScript } from "./bash";
import { modeOutput, type ShellMode } from "../shell/modes";
import type { ExecOutput, ShellSession } from "../shell/session";
import { modeString, S_ISGID, S_ISUID, S_ISVTX, type Cred } from "../world/perm";
import type { Host } from "../world/types";
import {
  blockersFor,
  credFor,
  entryAllows,
  findGroup,
  findUser,
  groupName,
  readSudoers,
  ruleAppliesTo,
  runasText,
  userName,
  type SudoEntry,
} from "../world/users";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { blocksOf, typeChar, unsupportedOption } from "./fs";
import { aloneOnLine, checkBudget, MAX_FILE_ARGS, MAX_OUTPUT, spendWork, tooManyArgs, workNotice } from "./limits";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * Droits et comptes : `chmod`, `chown`, `chgrp`, `umask`, `stat`, `id`, `groups`, `su`, `sudo`. Les
 * contrôles d'accès sont ceux du système de fichiers (`Vfs`, identité `session.cred`) ; les messages sont
 * ceux de GNU coreutils, de bash, de util-linux (`su`) et de sudo.
 */

const lines = (l: string[]) => l.join("\n");
const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });
const tryHelp = (tool: string) => `Try '${tool} --help' for more information.`;
const octal = (mode: number, width = 4) => (mode & 0o7777).toString(8).padStart(width, "0");
const join = (dir: string, name: string) => (dir === "/" ? `/${name}` : `${dir}/${name}`);

// ———————————————————————————————————————— modes (chmod, umask)

const CLASS_MASK = { u: 0o700 | S_ISUID, g: 0o070 | S_ISGID, o: 0o007 | S_ISVTX } as const;

/**
 * Nouveau mode après `spec` (octal, ou symbolique `[ugoa]*[+-=][rwxXst]*|[ugo]`, clauses séparées par
 * des virgules), comme `chmod` ; `null` si `spec` est invalide. Sans `ugoa`, les bits de l'umask ne
 * changent pas (comme `chmod +x`).
 */
export function applyMode(spec: string, old: number, isDir: boolean, umask: number): number | null {
  if (/^[0-7]+$/.test(spec)) {
    if (spec.length > 4 && !/^0+[0-7]{1,4}$/.test(spec)) return null;
    const v = parseInt(spec, 8);
    if (v > 0o7777) return null;
    // Comme GNU : un dossier garde ses bits setuid/setgid avec un mode octal court.
    return isDir && spec.length < 5 ? v | (old & (S_ISUID | S_ISGID)) : v;
  }
  let mode = old & 0o7777;
  for (const clause of spec.split(",")) {
    const m = /^([ugoa]*)(.*)$/.exec(clause)!;
    const who = m[1];
    let rest = m[2];
    if (rest === "") return null;
    const classes = who === "" || who.includes("a") ? "ugo" : who;
    let mask = 0;
    for (const c of classes) mask |= CLASS_MASK[c as "u" | "g" | "o"];
    while (rest !== "") {
      const op = rest[0];
      if (op !== "+" && op !== "-" && op !== "=") return null;
      rest = rest.slice(1);
      // Copie des droits d'une classe (`g=u`, `o+g`) ou liste de droits.
      const pm = /^([ugo]|[rwxXst]*)/.exec(rest)!;
      const perms = pm[1];
      rest = rest.slice(perms.length);
      let bits = 0;
      if (/^[ugo]$/.test(perms)) {
        const shift = perms === "u" ? 6 : perms === "g" ? 3 : 0;
        const v = (mode >> shift) & 7;
        bits = (v << 6) | (v << 3) | v;
      } else {
        for (const p of perms) {
          if (p === "r") bits |= 0o444;
          if (p === "w") bits |= 0o222;
          if (p === "x") bits |= 0o111;
          if (p === "X" && (isDir || (mode & 0o111) !== 0)) bits |= 0o111;
          if (p === "s") bits |= S_ISUID | S_ISGID;
          if (p === "t") bits |= S_ISVTX;
        }
      }
      let value = bits & mask;
      if (who === "") value &= ~(umask & 0o777);
      if (op === "+") mode |= value;
      else if (op === "-") mode &= ~value;
      else {
        // `=` : remplace les droits des classes ; un dossier garde ses bits setuid/setgid (GNU).
        let clear = mask;
        if (isDir) clear &= ~(S_ISUID | S_ISGID);
        if (who === "") clear &= ~(umask & 0o777);
        mode = (mode & ~clear) | value;
      }
    }
  }
  return mode;
}

/**
 * Fichiers d'une commande récursive (`-R`) : le chemin, puis son contenu (liens non suivis). Chaque nœud
 * dépense le travail de la ligne ; épuisé, le parcours s'arrête avec `workNotice` dans `errors`.
 */
function* walkTree(ctx: CommandContext, abs: string, shown: string, errors: string[], tool: string): Generator<{ abs: string; shown: string; top: boolean }> {
  const { host, session } = ctx;
  const stack = [{ abs, shown, top: true }];
  let visited = 0;
  while (stack.length > 0) {
    if (++visited % 64 === 0) checkBudget(ctx);
    if (!spendWork(ctx)) {
      errors.push(workNotice(tool));
      return;
    }
    const cur = stack.pop()!;
    yield cur;
    const info = host.vfs.stat(cur.abs, session.cred);
    const link = !cur.top && host.vfs.lstat(cur.abs, session.cred)?.kind === "symlink";
    if (info?.kind !== "dir" || link) continue;
    let names: string[];
    try {
      names = host.vfs.list(cur.abs, session.cred);
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      errors.push(`${tool}: cannot read directory '${cur.shown}': ${vfsMessage(e.code)}`);
      continue;
    }
    for (const n of [...names].reverse()) stack.push({ abs: join(cur.abs, n), shown: `${cur.shown.replace(/\/$/, "")}/${n}`, top: false });
  }
}

/** Un parcours `-R` s'est arrêté faute de travail : les opérandes suivants ne sont pas traités. */
const workStopped = (errors: string[], tool: string) => errors[errors.length - 1] === workNotice(tool);

function emitPerm(ctx: CommandContext, abs: string): void {
  const info = ctx.host.vfs.stat(abs);
  if (!info) return;
  ctx.events.emit({
    type: "perm_changed",
    host: ctx.host.ip,
    path: ctx.host.vfs.realpath(abs),
    mode: info.mode,
    owner: userName(ctx.host, info.owner),
    group: groupName(ctx.host, info.group),
  });
}

/** Options courtes communes à chmod, chown, chgrp. */
interface TreeFlags {
  recursive: boolean;
  verbose: boolean;
  changes: boolean;
  silent: boolean;
  noDeref: boolean;
}

/** Sépare les options (`-R`, `-v`, `-c`, `-f`, `-h` pour chown/chgrp) des opérandes. */
function parseTreeFlags(tool: string, args: string[], modeLike: (a: string) => boolean): { flags: TreeFlags; operands: string[] } | CommandResult {
  const flags: TreeFlags = { recursive: false, verbose: false, changes: false, silent: false, noDeref: false };
  const operands: string[] = [];
  let end = false;
  for (const a of args) {
    if (end || !a.startsWith("-") || a === "-" || (operands.length === 0 && modeLike(a))) {
      operands.push(a);
      continue;
    }
    if (a === "--") {
      end = true;
      continue;
    }
    if (a.startsWith("--")) return unsupportedOption(tool, a);
    for (const ch of a.slice(1)) {
      if (ch === "R") flags.recursive = true;
      else if (ch === "v") flags.verbose = true;
      else if (ch === "c") flags.changes = true;
      else if (ch === "f") flags.silent = true;
      else if (ch === "h" && tool !== "chmod") flags.noDeref = true;
      else return unsupportedOption(tool, `-${ch}`);
    }
  }
  return { flags, operands };
}

const chmod: Command = {
  name: "chmod",
  summary: "Change les droits d'accès d'un fichier.",
  manual: {
    synopsis: ["chmod [-Rvcf] mode fichier..."],
    description: [
      "chmod choisit qui peut lire (r), écrire (w) et exécuter (x) un fichier ; pour un dossier : lister son contenu (r), y créer ou supprimer des fichiers (w) et y entrer (x). Seul le propriétaire du fichier, ou root, peut changer ses droits.",
      "Mode en octal : un chiffre par classe (propriétaire, groupe, autres), avec r=4, w=2, x=1 : 640 donne rw- au propriétaire, r-- au groupe, rien aux autres. Mode symbolique : u (propriétaire), g (groupe), o (autres), a (tous), puis +, - ou =, puis les lettres.",
      "Bits spéciaux : u+s (setuid, 4000 : le programme tourne avec les droits de son propriétaire), g+s (setgid, 2000), +t (sticky, 1000 : dans un dossier, chacun ne supprime que ses fichiers).",
    ],
    options: [
      ["-R", "applique aussi à tout le contenu d'un dossier."],
      ["-v", "affiche chaque fichier traité."],
      ["-c", "affiche seulement les fichiers qui changent."],
      ["-f", "se tait sur les erreurs."],
    ],
    examples: [
      ["chmod 600 notes.txt", "toi seul peux lire et modifier le fichier."],
      ["chmod u+x script.sh", "rend le script exécutable pour toi."],
      ["chmod g-w,o= notes.txt", "retire l'écriture au groupe et tout aux autres."],
      ["chmod -R 750 projet", "tout le dossier : rwx pour toi, r-x pour le groupe."],
    ],
    notSimulated: "--reference, --preserve-root, les droits ACL.",
    seeAlso: ["ls", "chown", "umask", "stat"],
  },
  run(ctx) {
    const { host, session } = ctx;
    const parsed = parseTreeFlags("chmod", ctx.argv.slice(1), (a) => /^[-+=][rwxXstugo]*$/.test(a.split(",")[0]));
    if ("exitCode" in parsed) return parsed;
    const { flags, operands } = parsed;
    if (operands.length === 0) return fail(`chmod: missing operand\n${tryHelp("chmod")}`);
    const [spec, ...files] = operands;
    if (files.length === 0) return fail(`chmod: missing operand after '${spec}'\n${tryHelp("chmod")}`);
    if (files.length > MAX_FILE_ARGS) return tooManyArgs("chmod");
    if (applyMode(spec, 0, false, 0) === null) return fail(`chmod: invalid mode: '${spec}'\n${tryHelp("chmod")}`);
    const cred = session.cred;
    const errors: string[] = [];
    let stdout = "";
    const change = (abs: string, shown: string) => {
      let info: NodeInfo;
      try {
        host.vfs.checkSlash(shown, abs, cred);
        info = host.vfs.inspect(abs, { cred });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        errors.push(`chmod: cannot access '${shown}': ${vfsMessage(e.code)}`);
        return;
      }
      const mode = applyMode(spec, info.mode, info.kind === "dir", session.umask)!;
      try {
        host.vfs.chmod(abs, mode, cred);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        if (!flags.silent) errors.push(`chmod: changing permissions of '${shown}': ${vfsMessage(e.code)}`);
        else errors.push("");
        return;
      }
      const after = host.vfs.stat(abs)!.mode;
      const t = typeChar(info);
      if (after !== info.mode && (flags.verbose || flags.changes)) {
        stdout += `mode of '${shown}' changed from ${octal(info.mode)} (${modeString(t, info.mode).slice(1)}) to ${octal(after)} (${modeString(t, after).slice(1)})\n`;
      } else if (after === info.mode && flags.verbose) {
        stdout += `mode of '${shown}' retained as ${octal(after)} (${modeString(t, after).slice(1)})\n`;
      }
      emitPerm(ctx, abs);
    };
    for (const f of files) {
      if (workStopped(errors, "chmod")) break;
      const abs = host.vfs.resolve(session.cwd, f, session.home);
      if (!flags.recursive) {
        change(abs, f);
        continue;
      }
      for (const node of walkTree(ctx, abs, f, errors, "chmod")) {
        // chmod -R ne suit pas les liens rencontrés (il ne les modifie pas non plus).
        if (!node.top && host.vfs.lstat(node.abs, cred)?.kind === "symlink") continue;
        change(node.abs, node.shown);
        if (stdout.length > MAX_OUTPUT) break;
      }
    }
    return { stdout, stderr: errors.filter(Boolean).join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

/** `OWNER[:GROUP]`, `OWNER:`, `:GROUP` (noms ou numéros) ; message d'erreur de chown sinon. */
function parseOwnerSpec(host: Host, spec: string): { owner: number | null; group: number | null } | string {
  const sep = spec.includes(":") ? ":" : spec.includes(".") && !findUser(host, spec) ? "." : null;
  const [u, g] = sep ? [spec.slice(0, spec.indexOf(sep)), spec.slice(spec.indexOf(sep) + 1)] : [spec, null];
  let owner: number | null = null;
  let group: number | null = null;
  if (u !== "") {
    const user = findUser(host, u);
    if (user) owner = user.uid;
    else if (/^\d+$/.test(u)) owner = Number(u);
    else return `chown: invalid user: '${spec}'`;
    if (g === "") group = user ? user.gid : null;
  }
  if (g !== null && g !== "") {
    const grp = findGroup(host, g);
    if (grp) group = grp.gid;
    else if (/^\d+$/.test(g)) group = Number(g);
    else return `chown: invalid group: '${spec}'`;
  }
  return { owner, group };
}

function ownership(tool: "chown" | "chgrp"): Command["run"] {
  return (ctx) => {
    const { host, session } = ctx;
    const parsed = parseTreeFlags(tool, ctx.argv.slice(1), () => false);
    if ("exitCode" in parsed) return parsed;
    const { flags, operands } = parsed;
    if (operands.length === 0) return fail(`${tool}: missing operand\n${tryHelp(tool)}`);
    const [spec, ...files] = operands;
    if (files.length === 0) return fail(`${tool}: missing operand after '${spec}'\n${tryHelp(tool)}`);
    if (files.length > MAX_FILE_ARGS) return tooManyArgs(tool);
    let target: { owner: number | null; group: number | null };
    if (tool === "chgrp") {
      const grp = findGroup(host, spec);
      if (!grp && !/^\d+$/.test(spec)) return fail(`chgrp: invalid group: '${spec}'`);
      target = { owner: null, group: grp ? grp.gid : Number(spec) };
    } else {
      const t = parseOwnerSpec(host, spec);
      if (typeof t === "string") return fail(t);
      target = t;
    }
    const cred = session.cred;
    const errors: string[] = [];
    let stdout = "";
    const describe = (i: NodeInfo) => (tool === "chown" ? `${userName(host, i.owner)}:${groupName(host, i.group)}` : groupName(host, i.group));
    const change = (abs: string, shown: string, follow: boolean) => {
      let before: NodeInfo;
      // `lien/` désigne le dossier pointé, même avec -h.
      follow = follow || shown.endsWith("/");
      try {
        host.vfs.checkSlash(shown, abs, cred);
        before = host.vfs.inspect(abs, { cred, follow });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        errors.push(`${tool}: cannot access '${shown}': ${vfsMessage(e.code)}`);
        return;
      }
      try {
        host.vfs.chown(abs, target.owner, target.group, cred, follow);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        const what = tool === "chown" ? "ownership" : "group";
        errors.push(flags.silent ? "" : `${tool}: changing ${what} of '${shown}': ${vfsMessage(e.code)}`);
        return;
      }
      const after = host.vfs.inspect(abs, { follow });
      const label = tool === "chown" ? "ownership" : "group";
      if (describe(after) !== describe(before) && (flags.verbose || flags.changes)) {
        stdout += `changed ${label} of '${shown}' from ${describe(before)} to ${describe(after)}\n`;
      } else if (describe(after) === describe(before) && flags.verbose) {
        stdout += `${label} of '${shown}' retained as ${describe(after)}\n`;
      }
      if (follow || after.kind !== "symlink") emitPerm(ctx, abs);
    };
    for (const f of files) {
      if (workStopped(errors, tool)) break;
      const abs = host.vfs.resolve(session.cwd, f, session.home);
      if (!flags.recursive) {
        change(abs, f, !flags.noDeref);
        continue;
      }
      for (const node of walkTree(ctx, abs, f, errors, tool)) {
        // -R : les liens rencontrés sont modifiés eux-mêmes (jamais suivis), comme GNU.
        change(node.abs, node.shown, node.top && !flags.noDeref);
        if (stdout.length > MAX_OUTPUT) break;
      }
    }
    return { stdout, stderr: errors.filter(Boolean).join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  };
}

const chown: Command = {
  name: "chown",
  summary: "Change le propriétaire (et le groupe) d'un fichier.",
  manual: {
    synopsis: ["chown [-Rvcfh] propriétaire[:groupe] fichier...", "chown [-Rvcfh] :groupe fichier..."],
    description: [
      "chown donne un fichier à un autre utilisateur et/ou à un autre groupe. Seul root peut changer le propriétaire : passe par sudo. Le propriétaire d'un fichier peut seulement le donner à un de ses propres groupes (chown :groupe, ou chgrp).",
    ],
    options: [
      ["-R", "récursif : tout le contenu d'un dossier."],
      ["-v", "affiche chaque fichier traité ; -c : seulement ceux qui changent."],
      ["-f", "se tait sur les erreurs."],
      ["-h", "modifie un lien symbolique lui-même, pas sa cible."],
    ],
    examples: [
      ["sudo chown admin rapport.txt", "admin devient propriétaire."],
      ["sudo chown admin:admin rapport.txt", "propriétaire et groupe admin."],
      ["sudo chown -R www-data /var/www/html", "tout le site appartient au serveur web."],
      ["chown :sudo notes.txt", "change seulement le groupe."],
    ],
    notSimulated: "--reference, --from, --dereference.",
    seeAlso: ["chgrp", "chmod", "sudo"],
  },
  run: ownership("chown"),
};

const chgrp: Command = {
  name: "chgrp",
  summary: "Change le groupe d'un fichier.",
  manual: {
    synopsis: ["chgrp [-Rvcfh] groupe fichier..."],
    description: [
      "chgrp change le groupe d'un fichier, par exemple pour le partager avec les membres d'une équipe (les droits « g » de chmod). Le propriétaire ne peut choisir qu'un groupe dont il est membre (tape groups) ; root peut tout.",
    ],
    options: [
      ["-R", "récursif : tout le contenu d'un dossier."],
      ["-v", "affiche chaque fichier traité ; -c : seulement ceux qui changent."],
      ["-f", "se tait sur les erreurs."],
      ["-h", "modifie un lien symbolique lui-même, pas sa cible."],
    ],
    examples: [
      ["chgrp sudo notes.txt", "le groupe sudo devient celui du fichier."],
      ["ls -l notes.txt", "vérifie le groupe (4e colonne)."],
    ],
    notSimulated: "--reference, --dereference.",
    seeAlso: ["chown", "chmod", "groups"],
  },
  run: ownership("chgrp"),
};

const umask: Command = {
  name: "umask",
  summary: "Affiche ou change le masque des droits des nouveaux fichiers.",
  manual: {
    synopsis: ["umask [-S] [masque]"],
    description: [
      "Les fichiers que tu crées partent des droits 666 (et les dossiers de 777), moins les bits du masque. Avec le masque par défaut 022, un nouveau fichier a les droits 644 (rw-r--r--).",
      "Le masque vaut pour le shell en cours : il revient à 022 dans une nouvelle session.",
    ],
    options: [
      ["-S", "affiche le masque en symbolique (u=rwx,g=rx,o=rx)."],
      ["-p", "affiche la commande qui redonne ce masque (umask 0022)."],
    ],
    examples: [
      ["umask", "affiche le masque, par exemple 0022."],
      ["umask 077", "les prochains fichiers ne seront lisibles que par toi."],
      ["umask -S", "le même masque, en lettres."],
    ],
    seeAlso: ["chmod", "mkdir"],
  },
  run({ argv, session }) {
    let symbolic = false;
    let print = false;
    const args: string[] = [];
    for (const a of argv.slice(1)) {
      if (args.length === 0 && a === "-S") symbolic = true;
      else if (args.length === 0 && a === "-p") print = true;
      else if (args.length === 0 && a.startsWith("-") && a.length > 1 && !/^-[rwx]/.test(a)) return unsupportedOption("umask", a);
      else args.push(a);
    }
    const show = (mask: number) => {
      if (symbolic) {
        const allowed = ~mask & 0o777;
        const cls = (shift: number) => `${allowed & (4 << shift) ? "r" : ""}${allowed & (2 << shift) ? "w" : ""}${allowed & (1 << shift) ? "x" : ""}`;
        return `u=${cls(6)},g=${cls(3)},o=${cls(0)}\n`;
      }
      return print ? `umask ${octal(mask)}\n` : `${octal(mask)}\n`;
    };
    if (args.length === 0) return { stdout: show(session.umask), exitCode: 0 };
    const spec = args[0];
    if (/^\d+$/.test(spec)) {
      if (!/^[0-7]+$/.test(spec) || parseInt(spec, 8) > 0o777) return fail(`bash: umask: ${spec}: octal number out of range`);
      session.umask = parseInt(spec, 8);
      // Comme bash : avec -S, le nouveau masque est affiché.
      return { stdout: symbolic ? show(session.umask) : "", exitCode: 0 };
    }
    const allowed = applyMode(spec, ~session.umask & 0o777, true, 0);
    if (allowed === null) {
      const bad = spec.replace(/^[ugoa]*/, "")[0] ?? spec[0];
      return fail(`bash: umask: \`${bad}': invalid symbolic mode operator`);
    }
    session.umask = ~allowed & 0o777;
    return { stdout: symbolic ? show(session.umask) : "", exitCode: 0 };
  },
};

// ———————————————————————————————————————— stat

const FILE_TYPES = (i: NodeInfo) =>
  i.kind === "dir" ? "directory" : i.kind === "symlink" ? "symbolic link" : i.device ? "character special file" : i.size === 0 ? "regular empty file" : "regular file";

/** Nom comme le cite GNU (`shell-escape`) : entre apostrophes s'il contient un caractère spécial. */
function quoteName(name: string): string {
  return /^[A-Za-z0-9_./+,:=@%^-]+$/.test(name) ? name : `'${name.replace(/'/g, "'\\''")}'`;
}

function statTime(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.000000000 +0000`;
}

/** Blocs de 512 octets de `stat` : deux par bloc de 1 Kio. */
const statBlocks = (i: NodeInfo) => blocksOf(i) * 2;

function statFormat(format: string, host: Host, name: string, i: NodeInfo): string {
  return format.replace(/%(.)/g, (_, c: string) => {
    switch (c) {
      case "a":
        return (i.mode & 0o7777).toString(8);
      case "A":
        return modeString(typeChar(i), i.mode);
      case "b":
        return String(statBlocks(i));
      case "F":
        return FILE_TYPES(i);
      case "g":
        return String(i.group);
      case "G":
        return groupName(host, i.group);
      case "h":
        return String(i.nlink);
      case "i":
        return String(i.ino);
      case "n":
        return name;
      case "N":
        return i.kind === "symlink" ? `${quoteName(name)} -> ${quoteName(i.target ?? "")}` : quoteName(name);
      case "s":
        return String(i.size);
      case "u":
        return String(i.owner);
      case "U":
        return userName(host, i.owner);
      case "x":
      case "y":
      case "z":
        return statTime(i.mtime);
      case "X":
      case "Y":
      case "Z":
        return String(Math.floor(i.mtime.getTime() / 1000));
      case "%":
        return "%";
      default:
        return "?";
    }
  });
}

function statDefault(host: Host, name: string, i: NodeInfo): string {
  const pad = (s: string, n: number) => s.padEnd(n);
  const owner = `(${String(i.owner).padStart(5)}/${userName(host, i.owner).padStart(8)})`;
  const group = `(${String(i.group).padStart(5)}/${groupName(host, i.group).padStart(8)})`;
  const links = i.device ? `${pad(String(i.nlink), 5)} Device type: ${i.device.major},${i.device.minor}` : String(i.nlink);
  return [
    `  File: ${statFormat("%N", host, name, i)}`,
    `  Size: ${pad(String(i.size), 10)}\tBlocks: ${pad(String(statBlocks(i)), 10)} IO Block: ${pad("4096", 6)} ${FILE_TYPES(i)}`,
    `Device: ${i.device ? "0,5" : "8,1"}\tInode: ${pad(String(i.ino), 11)} Links: ${links}`,
    `Access: (${octal(i.mode)}/${modeString(typeChar(i), i.mode)})  Uid: ${owner}   Gid: ${group}`,
    `Access: ${statTime(i.mtime)}`,
    `Modify: ${statTime(i.mtime)}`,
    `Change: ${statTime(i.mtime)}`,
    " Birth: -",
    "",
  ].join("\n");
}

const stat: Command = {
  name: "stat",
  summary: "Affiche les informations d'un fichier (droits, propriétaire, taille, dates).",
  manual: {
    synopsis: ["stat [-L] [-c format] fichier..."],
    description: [
      "stat dit tout d'un fichier : type, taille, droits en octal et en lettres, propriétaire et groupe (numéro et nom), nombre de liens et dates.",
      "Format de -c : %a droits en octal, %A en lettres, %U et %u propriétaire, %G et %g groupe, %s taille, %n nom, %F type, %y date de modification, %h liens.",
    ],
    options: [
      ["-L", "suit les liens symboliques (aussi --dereference)."],
      ["-c format", "n'affiche que le format choisi (aussi --format=format)."],
    ],
    examples: [
      ["stat /etc/shadow", "tout sur le fichier des mots de passe."],
      ["stat -c '%a %U %n' /etc/passwd /etc/shadow", "droits en octal, propriétaire et nom."],
    ],
    notSimulated: "-f (système de fichiers), --printf, -t.",
    seeAlso: ["ls", "chmod", "file"],
  },
  run(ctx) {
    const { host, session } = ctx;
    let follow = false;
    let format: string | null = null;
    const files: string[] = [];
    const args = ctx.argv.slice(1);
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (files.length > 0 || !a.startsWith("-") || a === "-") files.push(a);
      else if (a === "-L" || a === "--dereference") follow = true;
      else if (a === "-c") {
        const v = args[++k];
        if (v === undefined) return fail(`stat: option requires an argument -- 'c'\n${tryHelp("stat")}`);
        format = v;
      } else if (a.startsWith("--format=")) format = a.slice("--format=".length);
      else if (a.startsWith("-c")) format = a.slice(2);
      else return unsupportedOption("stat", a);
    }
    if (files.length === 0) return fail(`stat: missing operand\n${tryHelp("stat")}`);
    if (files.length > MAX_FILE_ARGS) return tooManyArgs("stat");
    let stdout = "";
    const errors: string[] = [];
    for (const f of files) {
      checkBudget(ctx);
      const abs = host.vfs.resolve(session.cwd, f, session.home);
      try {
        host.vfs.checkSlash(f, abs, session.cred);
        // `lien/` désigne le dossier pointé, même sans -L.
        const info = host.vfs.inspect(abs, { cred: session.cred, follow: follow || f.endsWith("/") });
        stdout += format !== null ? `${statFormat(format, host, f, info)}\n` : statDefault(host, f, info);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        errors.push(`stat: cannot statx '${f}': ${vfsMessage(e.code)}`);
      }
    }
    return { stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

// ———————————————————————————————————————— id, groups

const id: Command = {
  name: "id",
  summary: "Affiche ton identité (uid, gid, groupes).",
  manual: {
    synopsis: ["id [-u|-g|-G] [-n] [utilisateur]"],
    description: [
      "id affiche ton numéro d'utilisateur (uid), ton groupe principal (gid) et tous tes groupes. L'uid 0 est celui de root, l'administrateur. Être dans le groupe sudo permet souvent de lancer des commandes en root.",
    ],
    options: [
      ["-u", "seulement l'uid."],
      ["-g", "seulement le gid du groupe principal."],
      ["-G", "tous les numéros de groupes."],
      ["-n", "avec -u, -g ou -G : les noms au lieu des numéros."],
    ],
    examples: [
      ["id", "uid, gid et groupes, avec leurs noms."],
      ["id -un", "seulement ton nom."],
      ["id admin", "l'identité d'un autre compte."],
    ],
    notSimulated: "-r, -z, -Z (SELinux).",
    seeAlso: ["whoami", "groups", "sudo"],
  },
  run({ argv, host, session }) {
    let which: "u" | "g" | "G" | null = null;
    let names = false;
    const users: string[] = [];
    for (const a of argv.slice(1)) {
      if (a.startsWith("-") && a.length > 1 && users.length === 0) {
        for (const ch of a.slice(1)) {
          if (ch === "u" || ch === "g" || ch === "G") which = ch;
          else if (ch === "n") names = true;
          else return unsupportedOption("id", `-${ch}`);
        }
      } else users.push(a);
    }
    if (users.length > 1) return fail(`id: extra operand '${users[1]}'\n${tryHelp("id")}`);
    if (names && which === null) return fail("id: cannot print only names or real IDs in default format");
    let cred: Cred = session.cred;
    if (users.length === 1) {
      const c = credFor(host, users[0]);
      if (!c) return fail(`id: '${users[0]}': no such user`);
      cred = c;
    }
    const u = (uid: number) => (names ? userName(host, uid) : String(uid));
    const g = (gid: number) => (names ? groupName(host, gid) : String(gid));
    if (which === "u") return { stdout: `${u(cred.uid)}\n`, exitCode: 0 };
    if (which === "g") return { stdout: `${g(cred.gid)}\n`, exitCode: 0 };
    const groups = [cred.gid, ...cred.groups.filter((x) => x !== cred.gid)];
    if (which === "G") return { stdout: `${groups.map(g).join(" ")}\n`, exitCode: 0 };
    const label = (n: number, name: string) => (name === String(n) ? String(n) : `${n}(${name})`);
    const text = `uid=${label(cred.uid, userName(host, cred.uid))} gid=${label(cred.gid, groupName(host, cred.gid))} groups=${groups.map((x) => label(x, groupName(host, x))).join(",")}`;
    return { stdout: `${text}\n`, exitCode: 0 };
  },
};

const groups: Command = {
  name: "groups",
  summary: "Affiche les groupes d'un utilisateur.",
  manual: {
    synopsis: ["groups [utilisateur...]"],
    description: [
      "groups liste les groupes dont tu fais partie, ou ceux d'un autre compte. Un fichier dont le groupe est l'un des tiens t'applique les droits « groupe » : le milieu de rwxr-x---.",
    ],
    examples: [
      ["groups", "tes groupes, par exemple recrue sudo."],
      ["groups admin", "les groupes du compte admin."],
    ],
    seeAlso: ["id", "chgrp"],
  },
  run({ argv, host, session }) {
    const names = (c: Cred) => [c.gid, ...c.groups.filter((x) => x !== c.gid)].map((x) => groupName(host, x)).join(" ");
    const users = argv.slice(1);
    const opt = users.find((a) => a.startsWith("-") && a.length > 1);
    if (opt) return unsupportedOption("groups", opt);
    if (users.length === 0) return { stdout: `${names(session.cred)}\n`, exitCode: 0 };
    let stdout = "";
    const errors: string[] = [];
    for (const name of users) {
      const c = credFor(host, name);
      if (c) stdout += `${name} : ${names(c)}\n`;
      else errors.push(`groups: '${name}': no such user`);
    }
    return { stdout, stderr: errors.join("\n"), exitCode: errors.length > 0 ? 1 : 0 };
  },
};

// ———————————————————————————————————————— su, sudo

const shortName = (host: Host) => host.hostname.split(".")[0];

/** Mot de passe du compte `user` de la machine (mêmes règles que sshd : vide = verrouillé). */
function passwordOk(host: Host, user: string, password: string): boolean {
  const account = host.accounts.find((a) => a.user === user);
  return account !== undefined && account.password !== "" && account.password === password;
}

/** Ouvre le shell de `target` sur la machine courante (`su`, `sudo -i`, `sudo -s`). */
function switchUser(session: ShellSession, host: Host, target: Cred, login: boolean, launcher: string): string {
  const entry = findUser(host, target.user);
  const home = entry?.home ?? (target.uid === 0 ? "/root" : `/home/${target.user}`);
  let warning = "";
  if (login) {
    let cwd = home;
    if (host.vfs.kind(home, target) !== "dir") {
      warning = `su: warning: cannot change directory to ${home}: No such file or directory`;
      cwd = "/";
    }
    session.pushHost({ host, user: target.user, home, cwd, label: host.ip, cred: target, via: "su", loginShell: true, launcher });
    return warning;
  }
  const env = session.copyEnv();
  env.env.set("HOME", home);
  env.env.set("SHELL", entry?.shell ?? "/bin/bash");
  if (target.uid !== 0) {
    env.env.set("USER", target.user);
    env.env.set("LOGNAME", target.user);
  }
  for (const k of ["HOME", "SHELL", "USER", "LOGNAME"]) env.exported.add(k);
  session.pushHost({ host, user: target.user, home, cwd: session.cwd, label: host.ip, cred: target, via: "su", env, launcher });
  return warning;
}

const su: Command = {
  name: "su",
  summary: "Ouvre un shell sous l'identité d'un autre utilisateur (mot de passe demandé).",
  manual: {
    synopsis: ["su [-] [utilisateur]"],
    description: [
      "su ouvre un shell sous l'identité d'un autre utilisateur (root par défaut) : il demande le mot de passe de ce compte. Rien ne s'affiche pendant que tu tapes le mot de passe, c'est normal. Un mauvais mot de passe donne « su: Authentication failure ».",
      "L'invite change (# pour root) ; exit referme ce shell et te rend ton identité. su se tape seul sur sa ligne.",
    ],
    options: [["-", "shell de connexion : dossier personnel et variables du compte (aussi -l, --login)."]],
    examples: [
      ["su admin", "devient admin, en restant dans le même dossier."],
      ["su - admin", "devient admin, dans son dossier personnel."],
      ["sudo su", "devient root avec ton propre mot de passe, si sudo te l'autorise."],
    ],
    notSimulated: "-c commande, -s shell, -p.",
    seeAlso: ["sudo", "exit", "whoami"],
  },
  opensShell: () => true,
  run(ctx) {
    const { host, session } = ctx;
    let login = false;
    const rest: string[] = [];
    for (const a of ctx.argv.slice(1)) {
      if (rest.length === 0 && (a === "-" || a === "-l" || a === "--login")) login = true;
      else if (rest.length === 0 && a.startsWith("-") && a.length > 1) return unsupportedOption("su", a);
      else rest.push(a);
    }
    if (rest.length > 1) {
      return fail(`(CyberLab) les arguments passés au shell (« su ${rest[0]} ${rest[1]} ») ne sont pas simulés : tape « su ${rest[0]} », puis la commande.`, 2);
    }
    if (!ctx.interactive) return fail(aloneOnLine("su", "su admin"));
    const name = rest[0] ?? "root";
    const target = credFor(host, name);
    if (!target) return fail(`su: user ${name} does not exist or the user entry does not contain all the required fields`);
    const from = session.cred;
    const become = (): string => {
      ctx.events.emit({ type: "user_switched", host: host.ip, from: from.user, to: target.user, via: "su" });
      return switchUser(session, host, target, login, ctx.argv.join(" "));
    };
    if (from.uid === 0) return { stdout: "", stderr: become(), exitCode: 0 };
    const mode: ShellMode = {
      masked: true,
      prompt: () => "Password: ",
      handle(line, s) {
        s.popMode();
        if (!passwordOk(host, target.user, line)) {
          s.lastStatus = 1;
          return modeOutput("", "su: Authentication failure", 1);
        }
        s.lastStatus = 0;
        return modeOutput("", become(), 0);
      },
    };
    session.pushMode(mode);
    return { stdout: "", exitCode: 0 };
  },
};

/** Durée de validité d'une authentification de sudo (`timestamp_timeout`, 15 minutes). */
const SUDO_TIMEOUT_MS = 15 * 60 * 1000;
const SUDO_TRIES = 3;

const SUDO_USAGE = lines([
  "usage: sudo -h | -K | -k | -V",
  "usage: sudo -v [-ABkNnS] [-g group] [-h host] [-p prompt] [-u user]",
  "usage: sudo -l [-ABkNnS] [-g group] [-h host] [-p prompt] [-U user] [-u user] [command [arg ...]]",
  "usage: sudo [-ABbEHkNnPS] [-r role] [-t type] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] [VAR=value] [-i | -s] [command [arg ...]]",
  "usage: sudo -e [-ABkNnS] [-r role] [-t type] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] file ...",
]);

/** Lignes de `sudo -l` : une par règle (et par changement de `runas`), étiquettes quand elles changent. */
function listRules(entries: SudoEntry[][]): string[] {
  const out: string[] = [];
  for (const rule of entries) {
    let line = "";
    let runas: string | null = null;
    let nopasswd = false;
    for (const e of rule) {
      const r = runasText(e);
      if (r !== runas) {
        if (line !== "") out.push(line);
        line = `    ${r} ${e.nopasswd ? "NOPASSWD: " : ""}${e.negated ? "!" : ""}${e.cmd}`;
        runas = r;
      } else {
        line += `, ${e.nopasswd !== nopasswd ? (e.nopasswd ? "NOPASSWD: " : "PASSWD: ") : ""}${e.negated ? "!" : ""}${e.cmd}`;
      }
      nopasswd = e.nopasswd;
    }
    if (line !== "") out.push(line);
  }
  return out;
}

function toExec(r: CommandResult): ExecOutput {
  return { stdout: r.stdout, stderr: r.stderr ?? "", exitCode: r.exitCode, clear: r.clear === true };
}

/** `sudo -i` / `sudo -s` (options avant la commande) : ouvre un shell. */
function sudoOpensShell(argv: string[]): boolean {
  for (let k = 1; k < argv.length; k++) {
    const a = argv[k];
    if (a === "--" || !a.startsWith("-") || a === "-") return false;
    if (a.startsWith("--")) continue;
    for (let j = 1; j < a.length; j++) {
      if (a[j] === "i" || a[j] === "s") return true;
      if (a[j] === "u") {
        if (j + 1 === a.length) k++;
        break;
      }
    }
  }
  return false;
}

const sudo: Command = {
  name: "sudo",
  summary: "Exécute une commande en tant que root (ou un autre utilisateur), selon /etc/sudoers.",
  manual: {
    synopsis: ["sudo [-u utilisateur] commande [argument...]", "sudo -l | -i | -s | -k"],
    description: [
      "sudo lance une commande avec les droits de root (ou d'un autre compte), si /etc/sudoers te l'autorise. Il demande ton propre mot de passe (pas celui de root), puis s'en souvient 15 minutes. Une règle NOPASSWD dispense du mot de passe pour les commandes qu'elle liste.",
      "Si tu n'es pas dans /etc/sudoers, sudo répond « recrue is not in the sudoers file. » Quand le mot de passe est demandé, ou pour ouvrir un shell (-i, -s), tape sudo seul sur sa ligne (sans ;, &&, | ni >). Les commandes internes du shell (cd, export…) ne passent pas par sudo.",
    ],
    options: [
      ["-u nom", "lance la commande en tant que cet utilisateur au lieu de root."],
      ["-l", "liste ce que tu as le droit de lancer avec sudo."],
      ["-i", "ouvre un shell de connexion root (exit pour revenir)."],
      ["-s", "ouvre un shell root en restant dans le même dossier."],
      ["-k", "oublie le mot de passe : il sera redemandé."],
    ],
    notSimulated: "-e (sudoedit), -b, -E, -H, -n, -v, -g, les options longues.",
    examples: [
      ["sudo -l", "ce que sudo te permet : la première chose à vérifier."],
      ["sudo cat /etc/shadow", "lit un fichier réservé à root."],
      ["sudo -u admin id", "lance id en tant qu'admin."],
      ["sudo -i", "ouvre un shell root."],
    ],
    seeAlso: ["su", "id", "exit"],
  },
  opensShell: (argv) => sudoOpensShell(argv),
  run(ctx) {
    const { host, session, world } = ctx;
    let list = false;
    let reset = false;
    let shell: "login" | "shell" | null = null;
    let target = "root";
    const args = ctx.argv.slice(1);
    let k = 0;
    for (; k < args.length; k++) {
      const a = args[k];
      if (!a.startsWith("-") || a === "-") break;
      if (a === "--") {
        k++;
        break;
      }
      if (a.startsWith("--")) return unsupportedOption("sudo", a);
      let stop = false;
      for (let j = 1; j < a.length && !stop; j++) {
        const ch = a[j];
        if (ch === "l") list = true;
        else if (ch === "k" || ch === "K") reset = true;
        else if (ch === "i") shell = "login";
        else if (ch === "s") shell = "shell";
        else if (ch === "u") {
          const v = j + 1 < a.length ? a.slice(j + 1) : args[++k];
          if (v === undefined) return fail(`sudo: option requires an argument -- 'u'\n${SUDO_USAGE}`);
          target = v;
          stop = true;
        } else return unsupportedOption("sudo", `-${ch}`);
      }
    }
    const command = args.slice(k);
    // `-k` : oublie l'authentification de l'utilisateur qui lance sudo.
    if (reset) session.setSudoTimestamp(session.cred.uid, undefined);
    if (!list && shell === null && command.length === 0) return reset ? { stdout: "", exitCode: 0 } : fail(SUDO_USAGE);
    if (shell !== null && command.length > 0) {
      return fail(`(CyberLab) « sudo -${shell === "login" ? "i" : "s"} commande » n'est pas simulé : tape « sudo ${command.join(" ")} ».`, 2);
    }
    // Un nouveau shell (sudo -i, sudo -s) ne s'ouvre que seul sur sa ligne, même sans mot de passe
    // (Ruling P7-R19) : une ligne garde une seule identité du début à la fin.
    if (shell !== null && !ctx.interactive) return fail(aloneOnLine("sudo", `sudo -${shell === "login" ? "i" : "s"}`));

    const me = session.cred;
    const targetCred = credFor(host, target);
    if (!targetCred) return fail(`sudo: unknown user ${target}`);
    // Un chemin de programme (`sudo /usr/bin/chmod`, `sudo -u appli /bin/cat`) désigne la commande simulée,
    // comme sudo qui compare le chemin absolu du programme à ses règles.
    const program = shell === null && command.length > 0 ? programAt(session.registry, host.vfs, session.cwd, session.home, command[0]) : null;
    const argv = shell !== null ? ["bash"] : program !== null ? [program, ...command.slice(1)] : command;
    const sudoers = readSudoers(host);
    const rules = sudoers.rules.filter((r) => ruleAppliesTo(host, r, me));
    const entries = rules.flatMap((r) => r.entries);
    let allowed: SudoEntry | undefined;
    // La dernière entrée qui correspond l'emporte ; `!commande` interdit.
    for (const e of entries) if (entryAllows(e, argv, target)) allowed = e.negated ? undefined : e;
    const warning = [...new Set(sudoers.ignored)].map((m) => `sudo: (CyberLab) règle non simulée, écartée (${m})`).join("\n");
    // Une règle écartée qui pouvait restreindre cet utilisateur : sudo refusé plutôt qu'élargi (P7-R5).
    const blockers = [...new Set(blockersFor(host, sudoers, me))];
    if (blockers.length > 0) {
      const refused = blockers.map((m) => `sudo: (CyberLab) règle non simulée (${m}) : sudo refusé par prudence`).join("\n");
      return fail(warning === "" ? refused : `${warning}\n${refused}`);
    }
    const withWarning = (r: CommandResult): CommandResult =>
      warning === "" ? r : { ...r, stderr: r.stderr ? `${warning}\n${r.stderr}` : warning };
    const now = world.clock().getTime();
    const at = session.sudoTimestamp(me.uid);
    const cached = at !== undefined && at <= now && now - at < SUDO_TIMEOUT_MS;
    const passwordless = me.uid === 0 || cached || (list ? entries.some((e) => e.nopasswd) : allowed?.nopasswd === true);
    const hostName = shortName(host);

    const proceed = (): CommandResult => {
      if (rules.length === 0 && me.uid !== 0) {
        return fail(list ? `Sorry, user ${me.user} may not run sudo on ${hostName}.` : `${me.user} is not in the sudoers file.`);
      }
      if (list) {
        const out: string[] = [];
        if (sudoers.defaults.length > 0) out.push(`Matching Defaults entries for ${me.user} on ${hostName}:`, `    ${sudoers.defaults.join(", ")}`, "");
        out.push(`User ${me.user} may run the following commands on ${hostName}:`, ...listRules(rules.map((r) => r.entries)));
        return { stdout: `${out.join("\n")}\n`, exitCode: 0 };
      }
      if (!allowed) {
        const shown = shell !== null ? "/bin/bash" : [`/usr/bin/${argv[0]}`, ...argv.slice(1)].join(" ");
        return fail(`Sorry, user ${me.user} is not allowed to execute '${shown}' as ${target} on ${hostName}.`);
      }
      if (shell !== null) {
        ctx.events.emit({ type: "user_switched", host: host.ip, from: me.user, to: targetCred.user, via: "sudo" });
        switchUser(session, host, targetCred, shell === "login", ctx.argv.join(" "));
        return { stdout: "", exitCode: 0 };
      }
      const cmd = session.registry.get(argv[0]);
      // `sudo ./f`, `sudo /chemin/x.sh` : comme `sudo bash f`, un script lancé par sudo n'est pas simulé.
      if (!cmd && argv[0].includes("/")) return { stdout: "", stderr: indirectScript(argv.join(" ")), exitCode: 126 };
      if (!cmd || SHELL_ONLY.has(argv[0])) return fail(`sudo: ${argv[0]}: command not found`);
      // Un shell ouvert par un sudo lancé par sudo (`sudo sudo -i`) : refusé comme hors d'une ligne seule ;
      // tape directement « sudo -i ».
      const interactive = ctx.interactive === true && !(argv[0] === "sudo" && sudoOpensShell(argv));
      // Une commande qui refusera d'ouvrir son shell hors d'une ligne seule ne démarre pas : l'identité
      // ne change pas (`sudo su; whoami`, `sudo -u deploy sudo -i`) ; un script de la bibliothèque
      // (`sudo python x.py`) n'est jamais lancé par le moteur.
      if (cmd.interfaceOnly !== true && (interactive || cmd.opensShell?.(argv) !== true)) {
        ctx.events.emit({ type: "user_switched", host: host.ip, from: me.user, to: targetCred.user, via: "sudo" });
      }
      ctx.events.emit({ type: "command_run", name: argv[0] });
      try {
        // Un niveau d'imbrication de plus (`sudo sudo …`, borne globale du moteur, Ruling P7-R20).
        return session.runAs(targetCred, () => session.nest(() => cmd.run({ ...ctx, argv, asProgram: true, interactive })));
      } catch (e) {
        if (e instanceof ReplayBudgetError || e instanceof ShellClosed || e instanceof UnboundShellError || e instanceof LimitExceeded) throw e;
        console.error(e);
        return fail(`${argv[0]}: erreur interne du simulateur (CyberLab)`);
      }
    };

    if (passwordless) {
      // Authentification encore valable : sudo la prolonge (une règle NOPASSWD n'en crée pas).
      if (cached) session.setSudoTimestamp(me.uid, now);
      return withWarning(proceed());
    }
    if (!ctx.interactive) return withWarning(fail(aloneOnLine("sudo", `sudo ${argv.join(" ") || "-l"}`)));
    let failures = 0;
    session.pushMode({
      masked: true,
      prompt: () => `[sudo] password for ${me.user}: `,
      handle(line, s) {
        if (!passwordOk(host, me.user, line)) {
          failures++;
          if (failures < SUDO_TRIES) return modeOutput("", "Sorry, try again.", 0);
          s.popMode();
          s.lastStatus = 1;
          return modeOutput("", `sudo: ${SUDO_TRIES} incorrect password attempts`, 1);
        }
        s.popMode();
        // Authentification retenue (15 min) pour un utilisateur de sudoers seulement.
        if (rules.length > 0) s.setSudoTimestamp(me.uid, world.clock().getTime());
        const r = proceed();
        s.lastStatus = r.exitCode;
        return toExec(r);
      },
    });
    return withWarning({ stdout: "", exitCode: 0 });
  },
};

export const permCommands: Command[] = [chmod, chown, chgrp, umask, stat, id, groups, su, sudo];
