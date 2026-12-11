import type { CommandRegistry } from "../commands/registry";
import type { CommandResult, GameHooks } from "../commands/types";
import { EVENT_LIMIT_MESSAGE, type EventLog } from "../events/eventLog";
import { MAX_OUTPUT } from "../limits";
import { spendWork, workNotice } from "../commands/limits";
import { canExec } from "../world/perm";
import type { World } from "../world/types";
import { DEV_NULL, VfsError, vfsMessage, type VfsErrorCode } from "../world/vfs";
import type { ForLoop, Pipeline, Redirect, Script, SimpleCommand, Word } from "./ast";
import { ReplayBudgetError, ShellClosed, UnboundShellError } from "./budget";
import { expandAssignment, expandWords, ExpansionError, type ExpandContext } from "./expand";
import type { PatternSteps } from "./glob";
import {
  LimitExceeded,
  limitMessage,
  MAX_LOOP_ITERATIONS,
  MAX_PATTERN_STEPS,
  MAX_SCRIPT_CHARS,
  MAX_SCRIPT_COMMANDS,
  MAX_SCRIPT_DEPTH,
  MAX_SUBSTITUTION_DEPTH,
} from "./limits";
import { parseScript, ScriptReader } from "./parser";
import { interactiveShell } from "../commands/bash";
import { programAt } from "../commands/programs";
import type { HostFrame } from "./modes";
import type { ExecOutput, OutputChunk, ShellSession } from "./session";

/** Ce dont l'exécuteur a besoin de la session (et que les commandes reçoivent dans leur contexte). */
export interface ExecEnv {
  session: ShellSession;
  world: World;
  events: EventLog;
  registry: CommandRegistry;
  game?: GameHooks;
  shouldStop?: () => boolean;
}

export interface ScriptIo {
  /** Entrée standard du script : lue par la première commande exécutée qui n'en a pas d'autre. */
  stdin: string;
  /** Ligne tapée à l'invite : une commande seule sur sa ligne peut y ouvrir un mode interactif. */
  interactive?: boolean;
  /**
   * Exécuté dans un sous-shell (script lancé par `bash`…) : variables, dossier courant et `$?` sont
   * rétablis à la fin, et `exit` n'y termine que lui.
   */
  subshell?: boolean;
  /** `$0` et paramètres positionnels (`$1`…, `$#`, `$@`) ; par défaut `bash` sans paramètre. */
  args?: { zero: string; params: readonly string[] };
  /** L'entrée du script est le terminal (vrai par défaut : ligne tapée). */
  stdinTerminal?: boolean;
}

const TRUNCATED = "\n(CyberLab) sortie tronquée à 1 Mio\n";

export function cap(text: string): string {
  return text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) + TRUNCATED : text;
}

/** `/dev/stdin`, `/dev/stdout`, `/dev/stderr` et `/dev/fd/0..2` : le descripteur désigné (émulés comme bash). */
function deviceFd(abs: string): 0 | 1 | 2 | null {
  if (abs === "/dev/stdin" || abs === "/dev/fd/0") return 0;
  if (abs === "/dev/stdout" || abs === "/dev/fd/1") return 1;
  if (abs === "/dev/stderr" || abs === "/dev/fd/2") return 2;
  return null;
}

/** Message de bash quand l'ouverture d'un fichier de redirection échoue. */
function vfsReason(code: VfsErrorCode): string {
  return vfsMessage(code === "EEXIST" ? "ENOENT" : code);
}

/** Les messages d'erreur n'ont pas de fin de ligne : elle est ajoutée quand ils vont dans un flux (tube, fichier). */
const asStream = (s: string) => (s === "" || s.endsWith("\n") ? s : `${s}\n`);

/**
 * Sorties de toute la ligne, dans l'ordre où elles apparaissent à l'écran. Chaque flux est borné à
 * `MAX_OUTPUT`.
 */
class LineOutput {
  chunks: OutputChunk[] = [];
  clear = false;
  private size = { stdout: 0, stderr: 0 };
  private full = { stdout: false, stderr: false };

  add(stream: OutputChunk["stream"], content: string): void {
    let text = stream === "stderr" ? content.replace(/\n$/, "") : content;
    if (text === "" || this.full[stream]) return;
    const room = MAX_OUTPUT - this.size[stream];
    if (text.length > room) {
      text = text.slice(0, room) + (stream === "stdout" ? TRUNCATED : TRUNCATED.trimEnd());
      this.full[stream] = true;
    }
    this.size[stream] += text.length;
    const last = this.chunks[this.chunks.length - 1];
    if (last?.stream === stream) last.text += stream === "stdout" ? text : `\n${text}`;
    else this.chunks.push({ stream, text });
  }

  /** `clear` affiché : ce qui précède disparaît de l'écran. */
  reset(): void {
    this.chunks = [];
    this.size = { stdout: 0, stderr: 0 };
    this.full = { stdout: false, stderr: false };
    this.clear = true;
  }

  result(exitCode: number): ExecOutput {
    const of = (s: OutputChunk["stream"]) => this.chunks.filter((c) => c.stream === s).map((c) => c.text);
    return {
      stdout: of("stdout").join(""),
      stderr: of("stderr").join("\n"),
      exitCode,
      clear: this.clear,
      chunks: this.chunks.map((c) => ({ ...c })),
    };
  }
}

/**
 * Destination d'un descripteur de sortie : l'écran (sortie ou erreurs de la ligne), un tube ou une
 * substitution (texte capturé), un fichier, /dev/null. `write` renvoie l'erreur d'écriture d'un fichier.
 */
interface Stream {
  write(text: string, fromStderr: boolean): VfsError | null;
  /** Sortie standard de l'écran : `clear` y efface ce qui précède. */
  readonly screen?: boolean;
}

/** Texte capturé (tube, substitution), borné à `MAX_OUTPUT` (la suite est perdue, comme `cap`). */
class Capture implements Stream {
  text = "";
  write(text: string, fromStderr: boolean): null {
    if (this.text.length <= MAX_OUTPUT) this.text += fromStderr ? asStream(text) : text;
    return null;
  }
}

const NULL_STREAM: Stream = { write: () => null };

class RedirectError extends Error {}

/** État partagé par toute une ligne (ou un script lancé par la session). */
interface LineState {
  env: ExecEnv;
  screen: LineOutput;
  /** Itérations de boucles déjà faites (`MAX_LOOP_ITERATIONS` pour toute la ligne). */
  iterations: number;
  /** Travail arithmétique de la ligne (`MAX_ARITH_LINE_WORK`). */
  arith: { used: number };
  /** Étapes de comparaison des motifs de `${X#…}` restantes pour la ligne (`MAX_PATTERN_STEPS`). */
  patterns: PatternSteps;
  /** Shell où la ligne a commencé : fermé (processus tué), la ligne s'arrête (Ruling P7-R17). */
  frame: HostFrame;
  /** Commandes exécutées par des scripts lancés par la ligne (`MAX_SCRIPT_COMMANDS`). */
  scriptCommands: number;
}

/**
 * Script en cours (fichier lu par `bash`, `./f`, `source`) : `name` préfixe les messages du shell
 * (`./x.sh: line 3: …` au lieu de `bash: …`, comme bash non interactif), `null` pour un fichier lu par
 * `source` à l'invite (bash interactif garde `bash: …`) ; `line` : ligne de la commande en cours ;
 * `fixed` : ligne figée (commandes d'une substitution `$(…)`, numérotées dans leur propre texte).
 */
interface ScriptFrame {
  name: string | null;
  line: number;
  fixed?: boolean;
}

/** Contexte d'exécution d'une liste : sous-shell ou non, profondeur de substitution, paramètres. */
interface Ctx {
  line: LineState;
  subshell: boolean;
  /** Une commande seule sur la ligne tapée peut ouvrir un mode interactif. */
  interactive: boolean;
  /** L'entrée standard est le terminal (ni tube, ni redirection `<`). */
  stdinTerminal: boolean;
  depth: number;
  args: { zero: string; params: readonly string[] };
  /** Maillons du tube en cours (texte de chaque commande) et place de celle-ci (`ps` les voit tourner). */
  pipeline?: { index: number; count: number; text(k: number): string };
  /** Script en cours d'exécution, s'il y en a un. */
  script?: ScriptFrame;
  /** Scripts imbriqués en cours (`MAX_SCRIPT_DEPTH`). */
  scriptDepth: number;
}

/**
 * Message du shell (`bash: …`) tel qu'un script l'affiche : `./x.sh: line 3: …`. Un message CyberLab
 * (refus d'une commande interactive…) reçoit le même préfixe ; ses lignes de conseil suivantes non.
 */
function say(ctx: Ctx, text: string): string {
  const frame = ctx.script;
  if (!frame || frame.name === null) return text;
  const where = `${frame.name}: line ${frame.line}: `;
  const replaced = text.includes("bash: ") ? text.replace(/^bash: /gm, () => where) : text;
  return replaced.startsWith("(CyberLab)") ? where + replaced : replaced;
}

interface Streams {
  out: Stream;
  err: Stream;
}

type Outcome = { status: number; exitShell: boolean };

function checkStop(ctx: Ctx): void {
  if (ctx.line.env.shouldStop?.()) throw new ReplayBudgetError();
  // Le shell de la ligne a été fermé (`kill -9 $$` dans un tube, une boucle, `$(…)`) : rien ne continue.
  if (ctx.line.frame.closed) throw new ShellClosed();
  // Journal plein (P7-R10) : la ligne s'arrête là.
  if (ctx.line.env.events.full() && !ctx.line.env.session.gameLineAtCap) throw new LimitExceeded(EVENT_LIMIT_MESSAGE);
}

/** Exécute une liste : `&&`/`||` selon le code de la dernière commande exécutée, `;` toujours. */
export function executeScript(env: ExecEnv, script: Script, io: ScriptIo): ExecOutput {
  const single = script.items.length === 1 ? script.items[0].pipeline.commands : [];
  const lone = single.length === 1 && single[0].kind === "simple" && single[0].redirects.length === 0 && single[0].assignments.length === 0;

  const screen = new LineOutput();
  const streams: Streams = {
    out: { screen: true, write: (t, fromErr) => (screen.add("stdout", fromErr ? asStream(t) : t), null) },
    err: { write: (t) => (screen.add("stderr", t), null) },
  };
  const ctx: Ctx = {
    line: { env, screen, iterations: 0, arith: { used: 0 }, patterns: { left: MAX_PATTERN_STEPS }, frame: env.session.currentFrame, scriptCommands: 0 },
    subshell: io.subshell === true,
    interactive: io.interactive === true && lone,
    stdinTerminal: io.stdinTerminal ?? true,
    depth: 0,
    scriptDepth: 0,
    args: io.args ?? { zero: "bash", params: [] },
  };
  const state = io.subshell ? env.session.snapshot() : null;
  let status: number;
  try {
    status = runList(ctx, script, io.stdin, streams).status;
  } catch (e) {
    if (e instanceof ShellClosed) {
      // Shell fermé par un signal : son message (« Connection to … closed. »), la ligne s'arrête là.
      const n = env.session.takeClosedNotice();
      if (n) {
        screen.add("stdout", n.stdout);
        screen.add("stderr", n.stderr);
      }
      status = n?.exitCode ?? 1;
      env.session.lastStatus = status;
      return screen.result(status);
    }
    // Borne dépassée ou développement impossible : comme bash interactif, le reste de la ligne est abandonné.
    const aborted = abortStatus(e);
    if (aborted === null) throw e;
    screen.add("stderr", (e as Error).message);
    status = aborted;
    env.session.lastStatus = status;
  } finally {
    if (state) env.session.restore(state);
  }
  return screen.result(status);
}

/** Code de sortie d'une erreur qui abandonne la ligne (ou le sous-shell), `null` pour toute autre. */
function abortStatus(e: unknown): number | null {
  if (e instanceof LimitExceeded) return 1;
  if (e instanceof ExpansionError) return e.status;
  return null;
}

/**
 * Exécute `fn` dans un sous-shell : un développement impossible n'arrête que lui (message, code). Une
 * borne dépassée (`LimitExceeded`) arrête toute la ligne.
 */
function inSubshell(ctx: Ctx, err: Stream, fn: () => Outcome): Outcome {
  try {
    return fn();
  } catch (e) {
    if (!(e instanceof ExpansionError)) throw e;
    err.write(say(ctx, e.message), true);
    return { status: e.status, exitShell: true };
  }
}

function runList(ctx: Ctx, script: Script, stdin: string, streams: Streams): Outcome {
  const session = ctx.line.env.session;
  let status = 0;
  let input: string | null = stdin;
  for (const item of script.items) {
    if (item.op === "&&" && status !== 0) continue;
    if (item.op === "||" && status === 0) continue;
    const r = runPipeline(ctx, item.pipeline, input ?? "", streams);
    input = null;
    status = r.status;
    session.lastStatus = status;
    if (r.exitShell) return { status, exitShell: true };
    if (ctx.line.frame.closed) throw new ShellClosed();
  }
  return { status, exitShell: false };
}

/**
 * Tube : chaque maillon écrit dans un texte capturé, lu par le suivant ; le dernier écrit directement
 * dans la sortie de la liste. Dans un tube de plusieurs commandes, chacune s'exécute dans un sous-shell.
 */
function runPipeline(ctx: Ctx, pipeline: Pipeline, stdin: string, streams: Streams): Outcome {
  const session = ctx.line.env.session;
  const sub = pipeline.commands.length > 1;
  const elementCtx: Ctx = sub ? { ...ctx, subshell: true } : ctx;
  let input = stdin;
  let last: Outcome = { status: 0, exitShell: false };
  // Texte des maillons calculé seulement si une commande le lit (`ps`), borné (I1).
  const commands = sub ? { count: pipeline.commands.length, text: (k: number) => commandText(pipeline.commands[k], session.env) } : undefined;
  pipeline.commands.forEach((cmd, i) => {
    const isLast = i === pipeline.commands.length - 1;
    const pipe = isLast ? null : new Capture();
    const io: Streams = { out: pipe ?? streams.out, err: streams.err };
    const state = sub ? session.snapshot() : null;
    // Après le premier maillon, l'entrée est le tube.
    const base: Ctx = commands ? { ...elementCtx, pipeline: { index: i, ...commands } } : elementCtx.pipeline ? { ...elementCtx, pipeline: undefined } : elementCtx;
    const c: Ctx = i > 0 ? { ...base, stdinTerminal: false } : base;
    const run = () => (cmd.kind === "for" ? runFor(c, cmd, input, io) : runCommand(c, cmd, input, io));
    try {
      last = sub ? inSubshell(c, io.err, run) : run();
    } finally {
      if (state) session.restore(state);
    }
    input = pipe ? cap(pipe.text) : "";
    checkStop(ctx);
  });
  return { status: last.status, exitShell: !sub && last.exitShell };
}

/**
 * Texte d'un maillon de tube tel que `ps` l'affiche : mots sans leurs guillemets (non développés : les
 * autres maillons n'ont pas encore commencé leur développement) ; une boucle est un sous-shell `bash`.
 */
function commandText(cmd: SimpleCommand, vars: Map<string, string>): string {
  if (cmd.kind !== "simple") return "bash";
  // Construit morceau par morceau et s'arrête à `MAX_PIPELINE_TEXT` caractères (valeurs énormes : tronquées).
  let out = "";
  const add = (t: string) => {
    if (out.length < MAX_PIPELINE_TEXT) out += t.slice(0, MAX_PIPELINE_TEXT - out.length);
  };
  // Variables simples (`$USER`) : leur valeur actuelle ; substitutions `$(…)` : non lancées, omises.
  const value = (p: { kind: string; name?: string }) => (p.kind === "param" ? (vars.get(p.name ?? "") ?? "") : "");
  cmd.words.forEach((w, i) => {
    if (out.length >= MAX_PIPELINE_TEXT) return;
    if (i > 0) add(" ");
    for (const seg of w.segments) {
      if (seg.kind === "literal" || seg.kind === "escaped" || seg.kind === "single") add(seg.text);
      else if (seg.kind === "double") for (const p of seg.parts) add(p.kind === "literal" ? p.text : value(p));
      else add(value(seg));
    }
  });
  return out;
}

/** Longueur maximale du texte d'un maillon de tube affiché par `ps`. */
const MAX_PIPELINE_TEXT = 4096;

/** Contexte de développement des mots : variables de la session, substitutions exécutées ici. */
function expander(ctx: Ctx, err: Stream): ExpandContext & { substStatus: number | null } {
  const session = ctx.line.env.session;
  const x = {
    budget: { used: 0 },
    arithWork: ctx.line.arith,
    patternSteps: ctx.line.patterns,
    shouldStop: ctx.line.env.shouldStop,
    vars: session.env,
    lastStatus: session.lastStatus,
    args: ctx.args,
    user: session.user,
    home: session.home,
    cwd: session.cwd,
    vfs: session.currentHost.vfs,
    cred: session.cred,
    shellPid: session.shellPid,
    substStatus: null as number | null,
    substitute: (source: string): string => {
      if (ctx.depth >= MAX_SUBSTITUTION_DEPTH) {
        throw new LimitExceeded(limitMessage("niveau d'imbrication des substitutions", MAX_SUBSTITUTION_DEPTH));
      }
      const parsed = parseScript(source);
      if (!parsed.ok) throw new ExpansionError(parsed.error, 2);
      const capture = new Capture();
      const state = session.snapshot();
      let r: Outcome;
      try {
        // Les commandes de la substitution sont numérotées dans son propre texte : la ligne du script reste
        // celle de la commande qui la contient.
        const script = ctx.script ? { ...ctx.script, fixed: true } : undefined;
        const sub: Ctx = { ...ctx, subshell: true, interactive: false, depth: ctx.depth + 1, script };
        r = session.nest(() => inSubshell(sub, err, () => runList(sub, parsed.script, "", { out: capture, err })));
      } finally {
        session.restore(state);
      }
      x.substStatus = r.status;
      return capture.text.slice(0, MAX_OUTPUT).replace(/\n+$/, "");
    },
  };
  return x;
}

/** Mot cible d'une redirection : exactement un mot après développement, sinon « ambiguous redirect ». */
function redirectTarget(word: Word, x: ExpandContext): string {
  const fields = expandWords([word], x);
  if (fields.length !== 1) throw new RedirectError(`bash: ${word.raw}: ambiguous redirect`);
  return fields[0];
}

/** Résout le chemin d'une redirection sur l'hôte courant. */
function resolve(env: ExecEnv, path: string): string {
  const { session } = env;
  return session.currentHost.vfs.resolve(session.cwd, path, session.home);
}

/**
 * Ouvre un fichier en écriture (tronqué sauf `>>`), comme le shell avant de lancer la commande, avec
 * l'identité du shell : droit d'écriture du fichier, ou du dossier pour le créer (droits 0666 moins l'umask).
 * Un seul événement par ouverture : `file_created` (fichier créé), `file_modified` (fichier tronqué par
 * `>`, ou complété par `>>` à la première écriture non vide).
 */
function openWrite(env: ExecEnv, path: string, abs: string, append: boolean): Stream {
  if (abs === DEV_NULL) return NULL_STREAM;
  if (path === "") throw new RedirectError("bash: : No such file or directory");
  const session = env.session;
  const host = session.currentHost;
  const vfs = host.vfs;
  const cred = session.cred;
  const mode = 0o666 & ~session.umask;
  const before = vfs.stat(abs, cred);
  // `> x/` : comme open(2), un nom fini par / ne peut pas être créé comme fichier.
  if (path.endsWith("/") && abs !== "/") throw new RedirectError(`bash: ${path}: ${before && before.kind !== "dir" ? "Not a directory" : "Is a directory"}`);
  const existed = before !== null;
  try {
    // Ouverture : un `>>` vers un fichier existant n'écrit rien mais vérifie le droit d'écriture.
    vfs.write(abs, "", { append, cred, mode });
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    throw new RedirectError(`bash: ${path}: ${vfsReason(e.code)}`);
  }
  // Fichier spécial (`/dev/null` par un lien…) : rien n'est créé ni modifié.
  const device = vfs.stat(abs, cred)?.device !== undefined;
  let reported = device;
  if (!device && (!existed || !append)) {
    env.events.emit({ type: existed ? "file_modified" : "file_created", host: host.ip, path: abs });
    reported = true;
  }
  return {
    write(text, fromStderr) {
      try {
        vfs.write(abs, fromStderr ? asStream(text) : text, { append: true, cred, mode });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return e;
      }
      if (!reported && text !== "") {
        reported = true;
        env.events.emit({ type: "file_modified", host: host.ip, path: abs });
      }
      return null;
    },
  };
}

function openRead(env: ExecEnv, path: string, abs: string): string {
  if (abs === DEV_NULL) return "";
  if (path === "") throw new RedirectError("bash: : No such file or directory");
  const host = env.session.currentHost;
  try {
    host.vfs.checkSlash(path, abs, env.session.cred);
    const content = host.vfs.read(abs, env.session.cred);
    env.events.emit({ type: "file_read", host: host.ip, path: abs });
    return content;
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    throw new RedirectError(`bash: ${path}: ${vfsReason(e.code)}`);
  }
}

interface Fds {
  in: string | null;
  /** `<` d'un fichier ordinaire : sa taille (ce que `fstat` de l'entrée donnerait). */
  inFile: { size: number } | null;
  out: Stream;
  err: Stream;
}

/**
 * Applique les redirections de gauche à droite (`2>&1` copie la destination courante de la sortie 1). En cas
 * d'échec, `error` est renvoyé avec les descripteurs tels qu'ils étaient : le message va là où pointe déjà
 * la sortie d'erreur (`cat 2>/dev/null < absent` ne dit rien).
 */
function applyRedirects(ctx: Ctx, redirects: Redirect[], streams: Streams, x: ExpandContext): { fds: Fds; error?: string } {
  const env = ctx.line.env;
  const fds: Fds = { in: null, inFile: null, out: streams.out, err: streams.err };
  const dup = (fd: 1 | 2) => (fd === 1 ? fds.out : fds.err);
  const assign = (fd: 1 | 2 | "&", t: Stream) => {
    if (fd === 1 || fd === "&") fds.out = t;
    if (fd === 2 || fd === "&") fds.err = t;
  };
  try {
    for (const r of redirects) {
      const target = redirectTarget(r.target, x);
      if (r.op === "<") {
        const abs = resolve(env, target);
        // `< /dev/stdin` : l'entrée reste la même.
        if (deviceFd(abs) !== 0) {
          fds.in = openRead(env, target, abs);
          const st = abs === DEV_NULL ? null : env.session.currentHost.vfs.stat(abs, env.session.cred);
          fds.inFile = st?.kind === "file" && st.device === undefined ? { size: st.size } : null;
        }
        continue;
      }
      if (r.fd === 0) throw new RedirectError(`(CyberLab) l'opérateur « 0${r.op} » n'est pas simulé.`);
      if (r.op === ">&") {
        if (target === "1" || target === "2") assign(r.fd, dup(Number(target) as 1 | 2));
        else if (/^\d+$/.test(target) || target === "-") {
          throw new RedirectError(`(CyberLab) la redirection « >&${target} » n'est pas simulée.`);
        } else if (r.fd === 1) {
          // `>&fichier` : comme `&>fichier`.
          assign("&", openWrite(env, target, resolve(env, target), false));
        } else {
          throw new RedirectError(`bash: ${target}: ambiguous redirect`);
        }
        continue;
      }
      const abs = resolve(env, target);
      const dev = deviceFd(abs);
      if (dev === 0) throw new RedirectError(`(CyberLab) la redirection vers ${target} n'est pas simulée.`);
      assign(r.fd, dev !== null ? dup(dev) : openWrite(env, target, abs, r.op === ">>"));
    }
  } catch (e) {
    if (!(e instanceof RedirectError)) throw e;
    return { fds, error: e.message };
  }
  return { fds };
}

/** Une commande de plus exécutée dans un script : ligne en cours, borne `MAX_SCRIPT_COMMANDS`. */
function scriptStep(ctx: Ctx, line: number | undefined): void {
  if (!ctx.script) return;
  if (!ctx.script.fixed && line !== undefined) ctx.script.line = line;
  if (++ctx.line.scriptCommands > MAX_SCRIPT_COMMANDS) {
    throw new LimitExceeded(limitMessage("nombre de commandes exécutées par les scripts", MAX_SCRIPT_COMMANDS));
  }
}

function runCommand(ctx: Ctx, cmd: Extract<SimpleCommand, { kind: "simple" }>, stdin: string, streams: Streams): Outcome {
  const env = ctx.line.env;
  const session = env.session;
  scriptStep(ctx, cmd.line);
  const x = expander(ctx, streams.err);
  // Ordre de bash : mots, redirections, puis affectations (de gauche à droite).
  const argv = expandWords(cmd.words, x);
  // Dans un script, une commande interne qui en changerait le déroulement (set -e, shift, read…) l'arrête.
  if (ctx.script && argv.length > 0 && SCRIPT_STOPPERS.has(argv[0]) && !(argv[0] === "set" && argv.length === 1)) {
    const shown = argv[0] === "set" ? `set ${argv[1]}` : argv[0];
    throw new ScriptStop(say(ctx, `(CyberLab) « ${shown} » n'est pas simulé dans un script : le script s'arrête.`));
  }
  const { fds, error } = applyRedirects(ctx, cmd.redirects, streams, x);
  if (error !== undefined) {
    fds.err.write(say(ctx, error), true);
    return { status: 1, exitShell: false };
  }
  const assign = (a: { name: string; value: string; append: boolean }) =>
    session.env.set(a.name, a.append ? (session.env.get(a.name) ?? "") + a.value : a.value);

  if (argv.length === 0) {
    // Affectations seules : elles restent dans le shell ; code = celui de la dernière substitution.
    for (const w of cmd.assignments) assign(expandAssignment(w, x));
    return { status: x.substStatus ?? 0, exitShell: false };
  }

  // `A=1 commande` : la variable n'existe (exportée) que pendant la commande.
  const saved = new Map<string, { value: string | undefined; exported: boolean }>();
  let result: CommandResult;
  try {
    for (const w of cmd.assignments) {
      const a = expandAssignment(w, x);
      if (!saved.has(a.name)) saved.set(a.name, { value: session.env.get(a.name), exported: session.exported.has(a.name) });
      assign(a);
      session.exported.add(a.name);
    }
    env.events.emit({ type: "command_run", name: argv[0] });
    // Script (`bash f`, `./f`, `source f`) : exécuté ici, sa sortie va directement aux descripteurs.
    const script = scriptLaunch(ctx, argv);
    if (script) return script(fds, fds.in ?? stdin);
    result = invoke(ctx, argv, fds.in ?? stdin, ctx.stdinTerminal && fds.in === null, fds.in !== null ? fds.inFile : null);
  } finally {
    for (const [name, s] of saved) {
      if (s.value === undefined) session.env.delete(name);
      else session.env.set(name, s.value);
      if (!s.exported) session.exported.delete(name);
    }
  }

  let stdout = result.stdout;
  // `clear` vers l'écran : il est effacé. Vers un fichier ou un tube : sa séquence d'échappement, comme bash.
  if (result.clear && fds.out.screen) {
    ctx.line.screen.reset();
    stdout = "";
  }

  let exitCode = result.exitCode;
  const writeOut = () => {
    const failure = fds.out.write(cap(stdout), false);
    if (failure) {
      exitCode = 1;
      // Vers le même fichier plein, ce message est perdu, comme dans bash.
      fds.err.write(say(ctx, `${argv[0] === "echo" ? "bash: echo" : argv[0]}: write error: ${vfsReason(failure.code)}`), true);
    }
  };
  const writeErr = () => {
    if (result.stderr && fds.err.write(say(ctx, result.stderr), true)) exitCode = 1;
  };
  // À l'écran, les erreurs d'une commande précèdent sa sortie ; dans un fichier, la sortie vient d'abord.
  if (fds.out.screen) {
    writeErr();
    writeOut();
  } else {
    writeOut();
    writeErr();
  }
  return { status: exitCode, exitShell: result.exitShell === true };
}

/** `for NOM in MOTS; do LISTE; done` : la liste est exécutée pour chaque mot, dans le shell courant. */
function runFor(ctx: Ctx, loop: ForLoop, stdin: string, streams: Streams): Outcome {
  const session = ctx.line.env.session;
  scriptStep(ctx, loop.line);
  const x = expander(ctx, streams.err);
  const items = loop.items === null ? ctx.args.params : expandWords(loop.items, x);
  const { fds, error } = applyRedirects(ctx, loop.redirects, streams, x);
  if (error !== undefined) {
    fds.err.write(say(ctx, error), true);
    return { status: 1, exitShell: false };
  }
  const body: Ctx = { ...ctx, interactive: false, stdinTerminal: ctx.stdinTerminal && fds.in === null };
  return session.nest(() => loopBody(ctx, loop, items, body, fds.in ?? stdin, fds));
}

function loopBody(ctx: Ctx, loop: ForLoop, items: readonly string[], body: Ctx, stdin: string, fds: Fds): Outcome {
  const session = ctx.line.env.session;
  let status = 0;
  let input = stdin;
  for (const item of items) {
    if (ctx.line.iterations >= MAX_LOOP_ITERATIONS) {
      throw new LimitExceeded(limitMessage("nombre d'itérations de boucle", MAX_LOOP_ITERATIONS));
    }
    ctx.line.iterations++;
    session.env.set(loop.name, item);
    const r = runList(body, loop.body, input, { out: fds.out, err: fds.err });
    input = "";
    status = r.status;
    if (r.exitShell) return { status, exitShell: true };
    checkStop(ctx);
  }
  return { status, exitShell: false };
}

function invoke(ctx: Ctx, argv: string[], stdin: string, stdinTerminal: boolean, stdinFile: { size: number } | null = null): CommandResult {
  const env = ctx.line.env;
  // Chemin d'un programme simulé (`/usr/bin/cat f`, `/bin/ls`) : la commande elle-même, comme `which` la situe.
  const program = programAt(env.registry, env.session.currentHost.vfs, env.session.cwd, env.session.home, argv[0]);
  if (program !== null) argv = [program, ...argv.slice(1)];
  const name = argv[0];
  const cmd = env.registry.get(name);
  // `./f/` (fichier) : « Not a directory » ; `./dd/` (dossier) : « Is a directory », code 126 comme bash.
  if (!cmd && name.includes("/") && name.endsWith("/")) {
    const host = env.session.currentHost;
    const abs = host.vfs.resolve(env.session.cwd, name, env.session.home);
    try {
      host.vfs.checkSlash(name, abs, env.session.cred);
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return { stdout: "", stderr: `bash: ${name}: ${vfsMessage(e.code)}`, exitCode: 126 };
    }
    const info = host.vfs.stat(abs, env.session.cred);
    if (info?.kind === "dir") return { stdout: "", stderr: `bash: ${name}: Is a directory`, exitCode: 126 };
    // Un nom avec / n'est pas cherché dans PATH : absent, c'est « No such file or directory » (127).
    if (info === null) return { stdout: "", stderr: `bash: ${name}: No such file or directory`, exitCode: 127 };
  }
  if (!cmd) {
    return {
      stdout: "",
      stderr: `bash: ${name}: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles.`,
      exitCode: 127,
    };
  }
  try {
    // La commande et ses enfants gardent l'identité, la machine et le dossier de leur lancement (P7-R17).
    return env.session.bind(() => cmd.run({
      argv,
      stdin,
      session: env.session,
      world: env.world,
      host: env.session.currentHost,
      events: env.events,
      game: env.game,
      shouldStop: env.shouldStop,
      interactive: ctx.interactive,
      subshell: ctx.subshell,
      stdinTerminal,
      ...(ctx.pipeline ? { pipeline: ctx.pipeline } : {}),
      ...(stdinFile ? { stdinFile } : {}),
    }));
  } catch (e) {
    // Borne dépassée par un enfant (`xargs`, `find -exec`, `sudo commande`) : toute la ligne s'arrête.
    if (e instanceof ReplayBudgetError || e instanceof ShellClosed || e instanceof UnboundShellError || e instanceof LimitExceeded) throw e;
    console.error(e);
    return { stdout: "", stderr: `${name}: erreur interne du simulateur (CyberLab)`, exitCode: 1 };
  }
}

// ———————————————————————————————————————— scripts

/**
 * Commandes internes de bash qui changent le déroulement d'un script et ne sont pas simulées : un script
 * qui en lance une s'arrête (exécuter la suite sans elles donnerait un faux résultat).
 */
const SCRIPT_STOPPERS = new Set(["set", "shift", "read", "return", "local", "declare", "typeset", "readonly", "trap", "eval", "exec", "getopts", "let", "wait", "mapfile", "readarray"]);

/** Arrêt d'un script (commande non simulée) : rattrapé par le script en cours, avec son message. */
class ScriptStop extends Error {}

/** Script lancé par une commande : exécuté avec les descripteurs de la commande (redirections appliquées). */
type ScriptLaunch = (fds: Fds, stdin: string) => Outcome;

/**
 * `bash f`, `sh f`, `bash -c texte`, `./f` (chemin avec `/`), `source f`, `. f` : le script s'exécute dans
 * l'exécuteur, avec le travail, les itérations et le shell de la ligne qui le lance. Sinon `null` (commande
 * du registre : `bash` seul, `bash --help`, options non simulées).
 */
function scriptLaunch(ctx: Ctx, argv: string[]): ScriptLaunch | null {
  const env = ctx.line.env;
  // `/bin/bash f`, `/usr/bin/sh -c …` : le chemin d'un programme simulé désigne la commande.
  const program = programAt(env.registry, env.session.currentHost.vfs, env.session.cwd, env.session.home, argv[0]);
  if (program !== null) argv = [program, ...argv.slice(1)];
  const name = argv[0];
  if (name === "bash" || name === "sh") {
    let k = 1;
    if (argv[k] === "--") k++;
    const first = argv[k];
    // `bash < f`, `cat f | bash`, `bash - < f` : le script est lu sur l'entrée standard ; depuis le
    // terminal, ce serait un bash interactif imbriqué (non simulé).
    if (first === undefined || (first === "-" && k === 1)) {
      return (fds, stdin) => {
        if (fds.in === null && ctx.stdinTerminal) {
          fds.err.write(say(ctx, interactiveShell(name)), true);
          return { status: 2, exitShell: false };
        }
        deeper(ctx);
        return inChild(ctx, () => runText(ctx, fds.in ?? stdin, { name, args: { zero: name, params: argv.slice(k + 1) }, subshell: true }, { ...fds, in: "" }, ""));
      };
    }
    if (k === 1 && first === "-c") {
      if (argv.length < 3) return null;
      const zero = argv[3] ?? name;
      return (fds, stdin) => {
        deeper(ctx);
        return inChild(ctx, () => runText(ctx, argv[2], { name: zero, args: { zero, params: argv.slice(4) }, subshell: true }, fds, stdin));
      };
    }
    if (k === 1 && first.startsWith("-") && first !== "-") return null;
    return (fds, stdin) => runFile(ctx, fds, stdin, { path: first, args: argv.slice(k + 1), prog: name, exec: false });
  }
  if (name === "source" || name === ".") {
    if (argv[1] === "--help") return null;
    return (fds, stdin) => sourceFile(ctx, argv, fds, stdin);
  }
  if (name.includes("/") && !name.endsWith("/") && !env.registry.get(name)) {
    return (fds, stdin) => runFile(ctx, fds, stdin, { path: name, args: argv.slice(1), prog: "bash", exec: true });
  }
  return null;
}

/** Interpréteurs lus sur la ligne `#!` d'un script exécuté par `./f` : bash, ou sh (le même shell ici). */
const SHEBANGS = new Set(["/bin/bash", "/usr/bin/bash", "/bin/sh", "/usr/bin/sh", "/usr/bin/env bash", "/usr/bin/env sh"]);

/**
 * Fichier d'un script, lu avec l'identité de la commande : contenu, ou message d'erreur et code (comme
 * bash : 127 fichier absent, 126 dossier, droits, fichier binaire).
 */
function readScript(
  ctx: Ctx,
  path: string,
  who: { prefix: string; exec: boolean },
): { ok: true; abs: string; text: string } | { ok: false; message: string; status: number } {
  const session = ctx.line.env.session;
  const host = session.currentHost;
  const vfs = host.vfs;
  const cred = session.cred;
  const fail = (reason: string, status: number) => ({ ok: false as const, message: `${who.prefix}: ${path}: ${reason}`, status });
  const abs = vfs.resolve(session.cwd, path, session.home);
  try {
    vfs.checkSlash(path, abs, cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    return fail(vfsMessage(e.code), e.code === "ENOENT" ? 127 : 126);
  }
  let info;
  try {
    info = vfs.stat(abs, cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    return fail(vfsMessage(e.code), 126);
  }
  if (info === null) return fail("No such file or directory", 127);
  if (info.kind === "dir") return fail("Is a directory", 126);
  // `./f` : le bit x est exigé (le noyau refuse sinon) ; `bash f` lit seulement le fichier.
  if (who.exec && !canExec(info, cred)) return fail("Permission denied", 126);
  let text: string;
  try {
    text = vfs.read(abs, cred);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    return fail(vfsMessage(e.code), 126);
  }
  ctx.line.env.events.emit({ type: "file_read", host: host.ip, path: abs });
  if (text.includes("\0") || text.startsWith("\x7fELF")) return fail(who.exec ? "cannot execute binary file: Exec format error" : "cannot execute binary file", 126);
  if (text.length > MAX_SCRIPT_CHARS) return fail(`(CyberLab) script trop long (${MAX_SCRIPT_CHARS} caractères au plus)`, 126);
  // Lire un script coûte au travail de la ligne (un script relancé en boucle ne lit pas sans fin) ; épuisé,
  // toute la ligne s'arrête.
  if (!spendWork({ session, host }, 1 + Math.floor(text.length / 256))) throw new LimitExceeded(workNotice("bash"));
  return { ok: true, abs, text };
}

/** Un script de plus dans la pile : au-delà de `MAX_SCRIPT_DEPTH`, toute la ligne s'arrête. */
function deeper(ctx: Ctx): void {
  if (ctx.scriptDepth >= MAX_SCRIPT_DEPTH) {
    throw new LimitExceeded(limitMessage("niveau d'imbrication des scripts (bash, ./script, source)", MAX_SCRIPT_DEPTH));
  }
}

/**
 * Script lancé : `script_run` (identité et machine de la commande qui le lance), puis `script_ended` quand il
 * se termine, même sur une erreur ou une borne dépassée (les événements entre les deux viennent du script).
 */
function scripted(ctx: Ctx, abs: string, run: () => Outcome): Outcome {
  const session = ctx.line.env.session;
  const at = { host: session.currentHost.ip, path: abs, user: session.cred.user };
  ctx.line.env.events.emit({ type: "script_run", ...at });
  // Script lancé depuis l'invite : ce qu'il écrit lui-même dans un fichier surveillé est testé à sa fin (P7-R33).
  const watched = ctx.scriptDepth === 0 ? session.watchScriptStart() : null;
  let finished = false;
  try {
    const out = run();
    finished = true;
    return out;
  } finally {
    if (watched !== null && finished) session.watchScriptEnd(watched);
    ctx.line.env.events.emit({ type: "script_ended", ...at });
  }
}

/**
 * Processus fils (`bash f`, `./f`) : il hérite du dossier, de l'umask et des seules variables exportées ;
 * rien n'en ressort (variables, `cd`, `exit` ne terminent que lui).
 */
function inChild(ctx: Ctx, fn: () => Outcome): Outcome {
  const session = ctx.line.env.session;
  const state = session.snapshot();
  try {
    for (const k of [...session.env.keys()]) if (!session.exported.has(k)) session.env.delete(k);
    session.lastStatus = 0;
    return { status: fn().status, exitShell: false };
  } finally {
    session.restore(state);
  }
}

/** `bash f`, `sh f` ou `./f` : le fichier est lu puis exécuté dans un processus fils. */
function runFile(ctx: Ctx, fds: Fds, stdin: string, o: { path: string; args: string[]; prog: string; exec: boolean }): Outcome {
  const r = readScript(ctx, o.path, { prefix: o.prog, exec: o.exec });
  if (!r.ok) {
    // `./f` : message du shell qui le lance ; `bash f` : message du nouveau bash.
    fds.err.write(o.exec ? say(ctx, r.message) : r.message, true);
    return { status: r.status, exitShell: false };
  }
  if (o.exec && r.text.startsWith("#!")) {
    const interp = r.text.slice(2, (r.text.indexOf("\n") + 1 || r.text.length + 1) - 1).trim().replace(/\s+/g, " ");
    if (!SHEBANGS.has(interp)) {
      const words = interp.split(" ");
      const base = words[0] === "/usr/bin/env" ? words.slice(0, 2).join(" ") : words[0];
      // Interpréteur connu suivi d'options (`#!/bin/bash -e`) : les options changeraient le déroulement.
      const message = SHEBANGS.has(base)
        ? `bash: ${o.path}: (CyberLab) les options de l'interpréteur (« #!${interp} ») ne sont pas simulées : écris #!${base} seul.`
        : `bash: ${o.path}: (CyberLab) l'interpréteur « ${interp} » n'est pas simulé : seuls #!/bin/bash et #!/bin/sh le sont.`;
      fds.err.write(say(ctx, message), true);
      return { status: 126, exitShell: false };
    }
  }
  deeper(ctx);
  return scripted(ctx, r.abs, () => inChild(ctx, () => runText(ctx, r.text, { name: o.path, args: { zero: o.path, params: o.args }, subshell: true }, fds, stdin)));
}

/** `source f [args]`, `. f [args]` : le fichier est exécuté dans le shell courant. */
function sourceFile(ctx: Ctx, argv: string[], fds: Fds, stdin: string): Outcome {
  const name = argv[0];
  const k = argv[1] === "--" ? 2 : 1;
  const file = argv[k];
  const fail = (message: string, status: number): Outcome => {
    fds.err.write(say(ctx, message), true);
    return { status, exitShell: false };
  };
  if (file === undefined) return fail(`bash: ${name}: filename argument required\n${name}: usage: ${name} filename [arguments]`, 2);
  const r = readScript(ctx, file, { prefix: "bash", exec: false });
  if (!r.ok) return fail(r.status === 126 && r.message.endsWith("Is a directory") ? `bash: ${name}: ${file}: is a directory` : r.message, 1);
  deeper(ctx);
  const params = argv.slice(k + 1);
  // Lu par un script : messages au nom du fichier ; à l'invite, bash interactif garde « bash: ».
  return scripted(ctx, r.abs, () =>
    runText(ctx, r.text, { name: ctx.script ? file : null, syntaxName: ctx.script ? file : `bash: ${file}`, args: params.length > 0 ? { zero: ctx.args.zero, params } : ctx.args, subshell: ctx.subshell }, fds, stdin),
  );
}

/**
 * Exécute le texte d'un script ligne par ligne, comme bash : chaque ligne est analysée puis exécutée ;
 * une erreur de syntaxe (ou une structure non simulée) arrête le script à sa ligne (code 2), un
 * développement impossible aussi. `exit` y met fin (`exitShell` : au processus fils de le rendre).
 */
function runText(
  ctx: Ctx,
  text: string,
  o: { name: string | null; syntaxName?: string; args: { zero: string; params: readonly string[] }; subshell: boolean },
  fds: Fds,
  stdin: string,
): Outcome {
  const frame: ScriptFrame = { name: o.name, line: 0 };
  const c: Ctx = {
    ...ctx,
    subshell: o.subshell,
    // Un script ne lit jamais une saisie : ni ssh, ni su, ni mot de passe (P7-R19).
    interactive: false,
    stdinTerminal: ctx.stdinTerminal && fds.in === null,
    args: o.args,
    script: frame,
    scriptDepth: ctx.scriptDepth + 1,
    pipeline: undefined,
  };
  return ctx.line.env.session.nest(() => readAndRun(ctx, c, frame, text, o, fds, stdin));
}

function readAndRun(
  ctx: Ctx,
  c: Ctx,
  frame: ScriptFrame,
  text: string,
  o: { name: string | null; syntaxName?: string; subshell: boolean },
  fds: Fds,
  stdin: string,
): Outcome {
  const streams: Streams = { out: fds.out, err: fds.err };
  const reader = new ScriptReader(text);
  const prefix = o.syntaxName ?? o.name ?? "bash";
  let status = 0;
  let input = stdin;
  for (let step = reader.next(); step !== null; step = reader.next()) {
    if (step.kind === "error") {
      const where = `${prefix}: line ${step.line}: `;
      const message = where + step.error.replace(/^bash: /, "");
      const shown = step.near ? `${message}\n${where}\`${reader.lines[step.line - 1] ?? ""}'` : message;
      fds.err.write(shown, true);
      return { status: 2, exitShell: false };
    }
    let r: Outcome;
    try {
      r = runList(c, step.script, input, streams);
    } catch (e) {
      // Commande non simulée qui changerait le déroulement : le script s'arrête (code 2).
      if (e instanceof ScriptStop) {
        fds.err.write(e.message, true);
        return { status: 2, exitShell: false };
      }
      // Développement impossible (`${X?vide}`) : comme bash non interactif, le script s'arrête là.
      if (!(e instanceof ExpansionError)) throw e;
      fds.err.write(say(c, e.message), true);
      return { status: e.status, exitShell: false };
    }
    input = "";
    status = r.status;
    if (r.exitShell) return { status, exitShell: true };
    checkStop(c);
  }
  return { status, exitShell: false };
}
