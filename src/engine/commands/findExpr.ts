import type { PatChar } from "../shell/glob";
import { matchPattern } from "../shell/glob";
import { findGroup, findUser } from "../world/users";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { baseName } from "./fileutil";
import { fileEvent, q } from "./fs";
import { MAX_FILE_ARGS, MAX_OUTPUT } from "./limits";
import { applyMode } from "./perm";
import { deepNotice, runChild } from "./exec";
import type { CommandContext, CommandResult } from "./types";

/**
 * Expression de `find` (GNU findutils) : analyse des tests, opérateurs et actions, évaluation, et
 * commandes lancées par `-exec` (identité et travail de la ligne de la session, jamais interactives).
 */

const DAY_MS = 24 * 3600 * 1000;

/** Erreur d'analyse de l'expression : message de GNU find, code 1, rien n'est parcouru. */
export class FindError extends Error {}

/** Élément visité : chemin réel, chemin affiché, profondeur, informations (`lstat`). */
export interface Visit {
  abs: string;
  shown: string;
  depth: number;
  info: NodeInfo;
}

export type Expr = { op: "and" | "or" | "comma"; l: Expr; r: Expr } | { op: "not"; e: Expr } | { op: "test"; test: (v: Visit) => boolean };

export interface ExecPlus {
  argv: string[];
  pending: string[];
}

/** État d'une exécution de `find`. */
export interface Run {
  ctx: CommandContext;
  out: string;
  errors: string[];
  status: number;
  /** Taille des erreurs gardées (bornée à `MAX_OUTPUT`, comme la sortie). */
  errSize: number;
  prune: boolean;
  /** Travail de la ligne épuisé : le parcours s'arrête (`workNotice`). */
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

/** Message d'erreur de find, gardé tant que les erreurs ne dépassent pas `MAX_OUTPUT`. */
export function addError(run: Run, message: string): void {
  if (run.errSize > MAX_OUTPUT) return;
  run.errSize += message.length + 1;
  run.errors.push(message);
}

/** Comparaison numérique de find : `+n` plus que, `-n` moins que, `n` exactement. */
function numeric(arg: string, flag: string): (v: number) => boolean {
  const m = /^([+-]?)(\d+)$/.exec(arg);
  if (!m) throw new FindError(`find: invalid argument ${q(arg)} to ${q(flag)}`);
  const n = Number(m[2]);
  return m[1] === "+" ? (v) => v > n : m[1] === "-" ? (v) => v < n : (v) => v === n;
}

/**
 * `-mtime n` / `-mmin n` comme GNU findutils (parser.c `get_relative_timestamp`, pred.c
 * `pred_timewindow`) : `a` = âge en ms au démarrage de find, `u` = unité.
 * - `-mtime` : origine = maintenant − 1 jour ; `-n` l'avance de 1 jour − 1 s. `+n` : a > (n+1)·u ;
 *   `-n` : a < n·u + 1 s ; `n` : n·u ≤ a < (n+1)·u (fraction de jour ignorée).
 * - `-mmin` : origine = maintenant. `+n` : a > n·u ; `-n` : a < n·u ; `n` : (n−1)·u ≤ a < n·u (un
 *   fichier modifié à l'instant correspond à `-mmin 1`, jamais à `-mmin 0`).
 */
function timeTest(arg: string, flag: "-mtime" | "-mmin"): (age: number) => boolean {
  const m = /^([+-]?)(\d+)$/.exec(arg);
  if (!m) throw new FindError(`find: invalid argument ${q(arg)} to ${q(flag)}`);
  const n = Number(m[2]);
  const u = flag === "-mtime" ? DAY_MS : 60_000;
  const lead = flag === "-mtime" ? 1 : 0;
  if (m[1] === "+") return (a) => a > (n + lead) * u;
  if (m[1] === "-") return (a) => a < n * u + (flag === "-mtime" ? 1000 : 0);
  return (a) => a >= (n + lead - 1) * u && a < (n + lead) * u;
}

const SIZE_UNITS: Record<string, number> = { c: 1, w: 2, b: 512, k: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/** Lance une commande du terminal pour `-exec` (identité et budget de la session, jamais interactive). */
function runExec(run: Run, argv: string[]): CommandResult {
  const o = runChild(run.ctx, argv);
  if (o.kind === "ran") return o.result;
  if (o.kind === "missing") return { stdout: "", stderr: `find: ${q(argv[0])}: No such file or directory`, exitCode: 1 };
  if (o.kind === "deep") return { stdout: "", stderr: deepNotice("find"), exitCode: 1 };
  run.stopped = true;
  return { stdout: "", exitCode: 1 };
}

function emitOutput(run: Run, r: CommandResult): void {
  if (r.stdout && run.out.length <= MAX_OUTPUT) run.out += r.stdout;
  if (r.stderr) addError(run, r.stderr.replace(/\n$/, ""));
}

export function flush(run: Run, batch: ExecPlus): void {
  if (batch.pending.length === 0) return;
  const r = runExec(run, [...batch.argv, ...batch.pending]);
  batch.pending = [];
  emitOutput(run, r);
  if (r.exitCode !== 0) run.status = 1;
}

export interface Parsed {
  expr: Expr | null;
  hasAction: boolean;
  maxdepth: number;
  mindepth: number;
  depthFirst: boolean;
  warnings: string[];
}

/** Analyse l'expression (GNU : `!` > `-a` implicite > `-o` > `,`). Les erreurs sont des `FindError`. */
/** Parenthèses et négations (`!`, `-not`) imbriquées dans une expression de find (P7-R23). */
export const MAX_FIND_NESTING = 64;

export function parseExpression(tokens: string[], run: Run): Parsed {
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

  let nesting = 0;
  /** Un niveau de parenthèses ou de négation de plus : la récursion de l'analyse et de l'évaluation est bornée. */
  const nested = <T,>(fn: () => T): T => {
    if (++nesting > MAX_FIND_NESTING) {
      throw new FindError(`find: (CyberLab) expression trop imbriquée : ${MAX_FIND_NESTING} niveaux au plus (parenthèses, !, -not)`);
    }
    try {
      return fn();
    } finally {
      nesting--;
    }
  };

  function primary(): Expr {
    const t = tokens[i++];
    if (t === "(") return nested(group);
    if (t === "!" || t === "-not") {
      if (!startsOperand(peek())) throw new FindError(`find: invalid expression; you have used a binary operator '${t}' with nothing after it.`);
      return { op: "not", e: nested(primary) };
    }
    return leaf(t);
  }

  function group(): Expr {
    if (peek() === ")") throw new FindError("find: invalid expression; empty parentheses are not allowed.");
    const e = parseOr();
    if (peek() !== ")") throw new FindError("find: invalid expression; I was expecting to find a ')' somewhere but did not see one.");
    i++;
    return e;
  }

  function leaf(t: string): Expr {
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
          const n = baseName(v.shown);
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
      case "-mtime":
      case "-mmin": {
        const ok = timeTest(arg(t), t);
        return test((x) => ok(now - x.info.mtime.getTime()));
      }
      case "-newer": {
        const file = arg(t);
        let ref: NodeInfo;
        try {
          const refAbs = vfs.resolve(session.cwd, file, session.home);
          vfs.checkSlash(file, refAbs, cred);
          ref = vfs.inspect(refAbs, { cred, follow: true });
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
          throw new FindError(`find: ${q(file)}: ${vfsMessage(e.code)}`);
        }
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
            addError(run, `find: cannot delete ${q(x.shown)}: ${vfsMessage(e.code)}`);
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
        if (plus && argv.some((a) => a.includes("{}"))) throw new FindError("find: Only one instance of {} is supported with -exec ... +");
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

/**
 * Évalue l'expression pour un nœud. Les chaînes `a -a b -a c …` (arbre penché à gauche, une par argument)
 * sont parcourues sans récursion ; la récursion ne suit que les parenthèses et `!` (`MAX_FIND_NESTING`).
 */
export function evaluate(e: Expr, v: Visit): boolean {
  const spine: Extract<Expr, { op: "and" | "or" | "comma" }>[] = [];
  let cur: Expr = e;
  while (cur.op === "and" || cur.op === "or" || cur.op === "comma") {
    spine.push(cur);
    cur = cur.l;
  }
  const leaf: Expr = cur;
  let acc = leaf.op === "not" ? !evaluate(leaf.e, v) : leaf.op === "test" ? leaf.test(v) : false;
  for (let k = spine.length - 1; k >= 0; k--) {
    const n = spine[k];
    if (n.op === "and") acc = acc && evaluate(n.r, v);
    else if (n.op === "or") acc = acc || evaluate(n.r, v);
    else acc = evaluate(n.r, v);
  }
  return acc;
}
