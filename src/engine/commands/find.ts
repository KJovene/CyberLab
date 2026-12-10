import { ReplayBudgetError } from "../shell/budget";
import type { PatChar } from "../shell/glob";
import { matchPattern } from "../shell/glob";
import type { ShellSession } from "../shell/session";
import { canExec, canRead } from "../world/perm";
import { findGroup, findUser } from "../world/users";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { joinShown } from "./files";
import { fileEvent, q } from "./fs";
import { checkBudget, MAX_FILE_ARGS, MAX_OUTPUT } from "./limits";
import { applyMode, SHELL_ONLY } from "./perm";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * `find` de GNU findutils : parcours en profondeur (noms triés, liens non suivis), expression de tests,
 * opérateurs et actions. Les dossiers fermés ne sont pas parcourus (« Permission denied », code 1) ;
 * `-exec` lance les commandes du terminal avec l'identité du shell, sans mode interactif.
 */

/** Fichiers examinés et commandes lancées par une commande `find` (et les `find` qu'elle lance). */
export const MAX_FIND_WORK = 100_000;
const WORK_NOTICE = `find: (CyberLab) recherche arrêtée : plus de ${MAX_FIND_WORK} fichiers examinés et commandes lancées pour une même commande.`;
/** Travail restant du `find` en cours dans une session (partagé par les `find` lancés par `-exec`). */
const activeWork = new WeakMap<ShellSession, { left: number }>();

const DAY_MS = 24 * 3600 * 1000;
const lines = (l: string[]) => l.join("\n");

class FindError extends Error {}

/** Élément visité : chemin réel, chemin affiché, profondeur, informations (`lstat`). */
interface Visit {
  abs: string;
  shown: string;
  depth: number;
  info: NodeInfo;
}

type Expr = { op: "and" | "or" | "comma"; l: Expr; r: Expr } | { op: "not"; e: Expr } | { op: "test"; test: (v: Visit) => boolean };

interface ExecPlus {
  argv: string[];
  pending: string[];
}

/** État d'une exécution de `find`. */
interface Run {
  ctx: CommandContext;
  out: string;
  errors: string[];
  status: number;
  prune: boolean;
  work: { left: number };
  stopped: boolean;
  batches: ExecPlus[];
}

const PREDICATES_NOT_SIMULATED = new Set([
  "-ok", "-okdir", "-execdir", "-regex", "-iregex", "-regextype", "-ls", "-fls", "-printf", "-fprintf", "-print0", "-fprint",
  "-fprint0", "-amin", "-atime", "-cmin", "-ctime", "-anewer", "-cnewer", "-newermt", "-links", "-inum", "-samefile", "-readable",
  "-writable", "-executable", "-nouser", "-nogroup", "-lname", "-ilname", "-xtype", "-used", "-follow", "-xdev", "-mount",
  "-noleaf", "-ignore_readdir_race", "-noignore_readdir_race", "-warn", "-nowarn", "-daystart", "-quit", "-fstype", "-context",
  "-files0-from", "-iwholename", "-help", "-version", "--help", "--version",
]);

/** Motif de `-name` : `\x` protège `x` (comme `fnmatch`). */
function patternOf(text: string, fold: boolean): PatChar[] {
  const out: PatChar[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    let quoted = false;
    if (c === "\\" && i + 1 < text.length) {
      c = text[++i];
      quoted = true;
    }
    out.push({ c: fold ? c.toLowerCase() : c, q: quoted });
  }
  return out;
}

/** Nom (dernier composant) d'un chemin affiché, pour `-name` : `projet/` → `projet`, `/` → `/`. */
function nameOf(shown: string): string {
  const n = shown.replace(/\/+$/, "");
  if (n === "") return shown === "" ? "" : "/";
  return n.slice(n.lastIndexOf("/") + 1);
}

/** Comparaison numérique de find : `+n` plus que, `-n` moins que, `n` exactement. */
function numeric(arg: string, flag: string): (v: number) => boolean {
  const m = /^([+-]?)(\d+)$/.exec(arg);
  if (!m) throw new FindError(`find: invalid argument ${q(arg)} to ${q(flag)}`);
  const n = Number(m[2]);
  return m[1] === "+" ? (v) => v > n : m[1] === "-" ? (v) => v < n : (v) => v === n;
}

const SIZE_UNITS: Record<string, number> = { c: 1, w: 2, b: 512, k: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/** Lance une commande du terminal pour `-exec` (identité et budget de la session, jamais interactive). */
function runExec(run: Run, argv: string[]): CommandResult {
  const { ctx } = run;
  checkBudget(ctx);
  run.work.left--;
  const name = argv[0];
  const cmd = ctx.session.registry.get(name);
  if (!cmd || SHELL_ONLY.has(name)) return { stdout: "", stderr: `find: ${q(name)}: No such file or directory`, exitCode: 1 };
  ctx.events.emit({ type: "command_run", name });
  try {
    return cmd.run({ ...ctx, argv, stdin: "", interactive: false });
  } catch (e) {
    if (e instanceof ReplayBudgetError) throw e;
    console.error(e);
    return { stdout: "", stderr: `${name}: erreur interne du simulateur (CyberLab)`, exitCode: 1 };
  }
}

function emitOutput(run: Run, r: CommandResult): void {
  if (r.stdout && run.out.length <= MAX_OUTPUT) run.out += r.stdout;
  if (r.stderr) run.errors.push(r.stderr.replace(/\n$/, ""));
}

function flush(run: Run, batch: ExecPlus): void {
  if (batch.pending.length === 0) return;
  const r = runExec(run, [...batch.argv, ...batch.pending]);
  batch.pending = [];
  emitOutput(run, r);
  if (r.exitCode !== 0) run.status = 1;
}

interface Parsed {
  expr: Expr | null;
  hasAction: boolean;
  maxdepth: number;
  mindepth: number;
  depthFirst: boolean;
  warnings: string[];
}

/** Analyse l'expression (GNU : `!` > `-a` implicite > `-o` > `,`). Les erreurs sont des `FindError`. */
function parseExpression(tokens: string[], run: Run): Parsed {
  const { ctx } = run;
  const { host, session } = ctx;
  const vfs = host.vfs;
  const cred = session.cred;
  const now = ctx.world.clock().getTime();
  const p: Parsed = { expr: null, hasAction: false, maxdepth: Infinity, mindepth: 0, depthFirst: false, warnings: [] };
  let i = 0;
  let firstTest: string | null = null;
  let lastPredicate: string | null = null;

  const peek = () => tokens[i];
  const arg = (flag: string): string => {
    if (i >= tokens.length) throw new FindError(`find: missing argument to ${q(flag)}`);
    return tokens[i++];
  };
  const test = (fn: (v: Visit) => boolean): Expr => ({ op: "test", test: fn });
  const globalOption = (flag: string) => {
    if (firstTest !== null) {
      p.warnings.push(
        `find: warning: you have specified the global option ${flag} after the argument ${firstTest}, but global options are not positional, i.e., ${flag} affects tests specified before it as well as those specified after it.  Please specify global options before other arguments.`,
      );
    }
  };
  const depthArg = (flag: string): number => {
    const v = arg(flag);
    if (!/^\d+$/.test(v)) throw new FindError(`find: Expected a positive decimal integer argument to ${flag}, but got ${q(v)}`);
    return Number(v);
  };
  const startsOperand = (t: string | undefined) => t !== undefined && t !== ")" && t !== "-o" && t !== "-or" && t !== ",";

  function primary(): Expr {
    const t = tokens[i++];
    if (t === "(") {
      if (peek() === ")") throw new FindError("find: invalid expression; empty parentheses are not allowed.");
      const e = parseOr();
      if (peek() !== ")") throw new FindError("find: invalid expression; I was expecting to find a ')' somewhere but did not see one.");
      i++;
      return e;
    }
    if (t === "!" || t === "-not") {
      if (!startsOperand(peek())) throw new FindError(`find: invalid expression; you have used a binary operator '${t}' with nothing after it.`);
      return { op: "not", e: primary() };
    }
    if (t === ")") throw new FindError("find: invalid expression; you have too many ')'");
    if (t === "-o" || t === "-or" || t === "-a" || t === "-and" || t === ",") {
      throw new FindError(`find: invalid expression; you have used a binary operator '${t}' with nothing before it.`);
    }
    if (!t.startsWith("-")) {
      const hint = lastPredicate !== null && ["-name", "-iname", "-path", "-wholename", "-ipath"].includes(lastPredicate);
      throw new FindError(`find: paths must precede expression: ${q(t)}${hint ? `\nfind: possible unquoted pattern after predicate ${q(lastPredicate!)}?` : ""}`);
    }
    lastPredicate = t;
    const isOption = t === "-maxdepth" || t === "-mindepth" || t === "-depth" || t === "-d";
    if (!isOption && firstTest === null) firstTest = t;
    switch (t) {
      case "-maxdepth":
        globalOption(t);
        p.maxdepth = depthArg(t);
        return test(() => true);
      case "-mindepth":
        globalOption(t);
        p.mindepth = depthArg(t);
        return test(() => true);
      case "-depth":
      case "-d":
        globalOption(t);
        p.depthFirst = true;
        return test(() => true);
      case "-true":
        return test(() => true);
      case "-false":
        return test(() => false);
      case "-name":
      case "-iname": {
        const fold = t === "-iname";
        const pat = patternOf(arg(t), fold);
        return test((v) => {
          const n = nameOf(v.shown);
          return matchPattern(pat, fold ? n.toLowerCase() : n);
        });
      }
      case "-path":
      case "-wholename":
      case "-ipath": {
        const fold = t === "-ipath";
        const pat = patternOf(arg(t), fold);
        return test((v) => matchPattern(pat, fold ? v.shown.toLowerCase() : v.shown));
      }
      case "-type": {
        const v = arg(t);
        const kinds = v.split(",");
        if (kinds.some((k) => !/^[bcdpfls]$/.test(k))) throw new FindError(`find: Unknown argument to -type: ${v}`);
        return test((x) => {
          const k = x.info.kind === "dir" ? "d" : x.info.kind === "symlink" ? "l" : x.info.device ? "c" : "f";
          return kinds.includes(k);
        });
      }
      case "-user":
      case "-group": {
        const v = arg(t);
        const id = t === "-user" ? findUser(host, v)?.uid : findGroup(host, v)?.gid;
        const num = id ?? (/^\d+$/.test(v) ? Number(v) : undefined);
        if (num === undefined) {
          throw new FindError(t === "-user" ? `find: ${q(v)} is not the name of a known user` : `find: ${q(v)} is not the name of an existing group`);
        }
        return test((x) => (t === "-user" ? x.info.owner : x.info.group) === num);
      }
      case "-uid":
      case "-gid": {
        const cmp = numeric(arg(t), t);
        return test((x) => cmp(t === "-uid" ? x.info.owner : x.info.group));
      }
      case "-perm": {
        const v = arg(t);
        const kind = v[0] === "-" || v[0] === "/" ? v[0] : "";
        const mode = applyMode(kind ? v.slice(1) : v, 0, false, 0);
        if (mode === null) throw new FindError(`find: invalid mode ${q(v)}`);
        return test((x) => {
          const m = x.info.mode & 0o7777;
          if (kind === "-") return (m & mode) === mode;
          if (kind === "/") return mode === 0 || (m & mode) !== 0;
          return m === mode;
        });
      }
      case "-size": {
        const v = arg(t);
        const m = /^([+-]?)(\d+)(.?)$/.exec(v);
        if (!m) throw new FindError(`find: invalid argument ${q(v)} to ${q(t)}`);
        const unit = SIZE_UNITS[m[3] === "" ? "b" : m[3]];
        if (unit === undefined) throw new FindError(`find: invalid -size type ${q(m[3])}`);
        const cmp = numeric(`${m[1]}${m[2]}`, t);
        return test((x) => cmp(Math.ceil(x.info.size / unit)));
      }
      case "-mtime": {
        const cmp = numeric(arg(t), t);
        return test((x) => cmp(Math.floor((now - x.info.mtime.getTime()) / DAY_MS)));
      }
      case "-mmin": {
        const cmp = numeric(arg(t), t);
        return test((x) => cmp(Math.ceil((now - x.info.mtime.getTime()) / 60000)));
      }
      case "-newer": {
        const file = arg(t);
        const ref = vfs.stat(vfs.resolve(session.cwd, file, session.home), cred);
        if (!ref) throw new FindError(`find: ${q(file)}: No such file or directory`);
        return test((x) => x.info.mtime.getTime() > ref.mtime.getTime());
      }
      case "-empty":
        return test((x) => {
          if (x.info.kind === "file") return !x.info.device && x.info.size === 0;
          if (x.info.kind !== "dir") return false;
          try {
            return vfs.list(x.abs, cred).length === 0;
          } catch (e) {
            if (!(e instanceof VfsError)) throw e;
            return false;
          }
        });
      case "-prune":
        return test(() => {
          run.prune = true;
          return true;
        });
      case "-print":
        p.hasAction = true;
        return test((x) => {
          if (run.out.length <= MAX_OUTPUT) run.out += `${x.shown}\n`;
          return true;
        });
      case "-delete":
        p.hasAction = true;
        p.depthFirst = true;
        return test((x) => {
          if (x.shown === ".") return true;
          try {
            if (x.info.kind === "dir") vfs.rmdir(x.abs, cred);
            else vfs.remove(x.abs, cred);
          } catch (e) {
            if (!(e instanceof VfsError)) throw e;
            run.errors.push(`find: cannot delete ${q(x.shown)}: ${vfsMessage(e.code)}`);
            run.status = 1;
            return false;
          }
          fileEvent(ctx, "file_deleted", x.abs);
          return true;
        });
      case "-exec": {
        p.hasAction = true;
        const argv: string[] = [];
        let plus = false;
        for (;;) {
          if (i >= tokens.length) throw new FindError("find: missing argument to '-exec'");
          const a = tokens[i++];
          if (a === ";") break;
          if (a === "+" && argv[argv.length - 1] === "{}") {
            plus = true;
            argv.pop();
            break;
          }
          argv.push(a);
        }
        if (argv.length === 0) throw new FindError("find: missing argument to '-exec'");
        if (plus) {
          const batch: ExecPlus = { argv, pending: [] };
          run.batches.push(batch);
          return test((x) => {
            batch.pending.push(x.shown);
            if (batch.argv.length + batch.pending.length >= MAX_FILE_ARGS) flush(run, batch);
            return true;
          });
        }
        return test((x) => {
          const r = runExec(run, argv.map((a) => a.replaceAll("{}", x.shown)));
          emitOutput(run, r);
          return r.exitCode === 0;
        });
      }
      default:
        if (PREDICATES_NOT_SIMULATED.has(t) || /^-newer[aBcmt][aBcmt]$/.test(t)) {
          throw new FindError(`find: (CyberLab) ${q(t)} n'est pas simulé. Tape « man find » pour les tests et actions disponibles.`);
        }
        throw new FindError(`find: unknown predicate ${q(t)}`);
    }
  }

  function parseAnd(): Expr {
    let left = primary();
    for (;;) {
      const t = peek();
      if (t === "-a" || t === "-and") {
        i++;
        if (!startsOperand(peek())) throw new FindError(`find: invalid expression; you have used a binary operator '${t}' with nothing after it.`);
        left = { op: "and", l: left, r: primary() };
      } else if (startsOperand(t)) {
        left = { op: "and", l: left, r: primary() };
      } else return left;
    }
  }

  function parseOr(): Expr {
    let left = parseAnd();
    while (peek() === "-o" || peek() === "-or") {
      const t = tokens[i++];
      if (!startsOperand(peek())) throw new FindError(`find: invalid expression; you have used a binary operator '${t}' with nothing after it.`);
      left = { op: "or", l: left, r: parseAnd() };
    }
    return left;
  }

  function parseComma(): Expr {
    let left = parseOr();
    while (peek() === ",") {
      i++;
      if (!startsOperand(peek())) throw new FindError("find: invalid expression; you have used a binary operator ',' with nothing after it.");
      left = { op: "comma", l: left, r: parseOr() };
    }
    return left;
  }

  if (tokens.length > 0) {
    p.expr = parseComma();
    if (i < tokens.length) throw new FindError(tokens[i] === ")" ? "find: invalid expression; you have too many ')'" : `find: unknown predicate ${q(tokens[i])}`);
  }
  return p;
}

function evaluate(e: Expr, v: Visit): boolean {
  switch (e.op) {
    case "and":
      return evaluate(e.l, v) && evaluate(e.r, v);
    case "or":
      return evaluate(e.l, v) || evaluate(e.r, v);
    case "comma":
      evaluate(e.l, v);
      return evaluate(e.r, v);
    case "not":
      return !evaluate(e.e, v);
    case "test":
      return e.test(v);
  }
}

/** Parcours d'un point de départ : pré-ordre, ou post-ordre avec `-depth`/`-delete`, sans récursion. */
function walk(run: Run, start: Visit, parsed: Parsed, expr: Expr): void {
  const { ctx } = run;
  const vfs = ctx.host.vfs;
  const cred = ctx.session.cred;
  type Item = Visit & { post: boolean };
  const stack: Item[] = [{ ...start, post: false }];
  const visit = (v: Visit) => {
    run.prune = false;
    if (v.depth >= parsed.mindepth) evaluate(expr, v);
  };
  let steps = 0;
  while (stack.length > 0 && !run.stopped) {
    if (--run.work.left < 0) {
      run.stopped = true;
      break;
    }
    if (++steps % 32 === 0) checkBudget(ctx);
    const item = stack.pop()!;
    if (item.post) {
      visit(item);
      continue;
    }
    let descend = item.info.kind === "dir" && item.depth < parsed.maxdepth;
    if (!parsed.depthFirst) {
      visit(item);
      if (run.prune) descend = false;
    }
    if (!descend) {
      if (parsed.depthFirst) visit(item);
      continue;
    }
    if (parsed.depthFirst) stack.push({ ...item, post: true });
    if (!canRead(item.info, cred) || !canExec(item.info, cred)) {
      run.errors.push(`find: ${q(item.shown)}: Permission denied`);
      run.status = 1;
      continue;
    }
    let names: string[];
    try {
      names = vfs.list(item.abs, cred);
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      run.errors.push(`find: ${q(item.shown)}: ${vfsMessage(e.code)}`);
      run.status = 1;
      continue;
    }
    for (let k = names.length - 1; k >= 0; k--) {
      const abs = item.abs === "/" ? `/${names[k]}` : `${item.abs}/${names[k]}`;
      const shown = joinShown(item.shown, names[k]);
      try {
        stack.push({ abs, shown, depth: item.depth + 1, info: vfs.inspect(abs, { cred, follow: false }), post: false });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        run.errors.push(`find: ${q(shown)}: ${vfsMessage(e.code)}`);
        run.status = 1;
      }
    }
  }
}

const find: Command = {
  name: "find",
  summary: "Cherche des fichiers dans une arborescence (nom, type, droits, taille, date…).",
  manual: lines([
    "find [chemin...] [expression]",
    "",
    "À quoi ça sert : parcourir des dossiers et lister les fichiers qui vérifient des critères.",
    "Sans chemin, find part du dossier courant (.) ; sans action, il affiche les chemins trouvés.",
    "",
    "Tests courants :",
    "  -name motif     nom (motif entre apostrophes : -name '*.conf') ; -iname sans la casse",
    "  -path motif     chemin complet (-ipath sans la casse)",
    "  -type f|d|l     fichier, dossier, lien symbolique",
    "  -user nom       propriétaire ; -group nom : groupe",
    "  -perm mode      droits exacts ; -perm -4000 : au moins ces bits (setuid) ; -perm /6000 : l'un d'eux",
    "  -size n[ckMG]   taille (+n : plus de, -n : moins de) ; sans unité, en blocs de 512 octets",
    "  -mtime n        modifié il y a n jours (-1 : moins d'un jour, +7 : plus de 7) ; -mmin : en minutes",
    "  -newer f        modifié après le fichier f",
    "  -empty          fichier ou dossier vide",
    "  -maxdepth n     ne descend pas plus de n niveaux ; -mindepth n : ignore les n premiers",
    "",
    "Opérateurs : ! (non), -o (ou), -a (et, implicite), \\( … \\) pour grouper.",
    "Actions :",
    "  -print                 affiche le chemin",
    "  -exec cmd {} \\;        lance cmd pour chaque fichier ({} = le chemin)",
    "  -exec cmd {} +         lance cmd une fois avec beaucoup de fichiers",
    "  -delete                supprime (fichiers puis dossiers vidés)",
    "  -prune                 ne descend pas dans ce dossier",
    "",
    "Exemples :",
    "  find / -name '*.conf' 2>/dev/null       fichiers .conf, sans les erreurs d'accès",
    "  find / -type f -perm -4000 2>/dev/null  programmes setuid",
    "  find . -name '*.log' -exec grep -l ERROR {} \\;",
    "",
    "Un dossier que tu ne peux pas lire donne « Permission denied » et n'est pas parcouru.",
    "Non simulés : -regex, -printf, -ls, -execdir, -ok…",
  ]),
  run(ctx) {
    const { session, host } = ctx;
    const args = ctx.argv.slice(1);
    let k = 0;
    while (k < args.length && /^-[HLPDO]/.test(args[k])) {
      if (args[k] !== "-P") {
        return { stdout: "", stderr: `find: (CyberLab) l'option ${q(args[k])} n'est pas simulée (find ne suit pas les liens).`, exitCode: 1 };
      }
      k++;
    }
    const paths: string[] = [];
    while (k < args.length && !(args[k].startsWith("-") && args[k].length > 1) && !["(", "!", ")", ","].includes(args[k])) paths.push(args[k++]);
    if (paths.length === 0) paths.push(".");

    const owner = !activeWork.has(session);
    const work = activeWork.get(session) ?? { left: MAX_FIND_WORK };
    if (owner) activeWork.set(session, work);
    const run: Run = { ctx, out: "", errors: [], status: 0, prune: false, work, stopped: false, batches: [] };
    try {
      if (work.left <= 0) return { stdout: "", stderr: WORK_NOTICE, exitCode: 1 };
      let parsed: Parsed;
      try {
        parsed = parseExpression(args.slice(k), run);
      } catch (e) {
        if (!(e instanceof FindError)) throw e;
        return { stdout: "", stderr: e.message, exitCode: 1 };
      }
      run.errors.push(...parsed.warnings);
      const print: Expr = {
        op: "test",
        test: (v) => {
          if (run.out.length <= MAX_OUTPUT) run.out += `${v.shown}\n`;
          return true;
        },
      };
      const expr: Expr = parsed.expr === null ? print : parsed.hasAction ? parsed.expr : { op: "and", l: parsed.expr, r: print };
      const vfs = host.vfs;
      for (const start of paths) {
        if (run.stopped) break;
        checkBudget(ctx);
        const abs = vfs.resolve(session.cwd, start, session.home);
        let info: NodeInfo;
        try {
          if (start === "") throw new VfsError("ENOENT", start);
          info = vfs.inspect(abs, { cred: session.cred, follow: start.endsWith("/") });
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
          run.errors.push(`find: ${q(start)}: ${vfsMessage(e.code)}`);
          run.status = 1;
          continue;
        }
        walk(run, { abs, shown: start, depth: 0, info }, parsed, expr);
      }
      for (const batch of run.batches) if (!run.stopped) flush(run, batch);
      if (run.stopped || work.left < 0) {
        run.errors.push(WORK_NOTICE);
        run.status = 1;
      }
      return { stdout: run.out, stderr: run.errors.join("\n"), exitCode: run.status };
    } finally {
      if (owner) activeWork.delete(session);
    }
  },
};

export const findCommands: Command[] = [find];
