import type { CommandRegistry } from "../commands/registry";
import type { CommandResult, GameHooks } from "../commands/types";
import type { EventLog } from "../events/eventLog";
import { MAX_OUTPUT } from "../limits";
import type { World } from "../world/types";
import { DEV_NULL, VfsError, type VfsErrorCode } from "../world/vfs";
import { hasExpansion, literalText, type Pipeline, type Redirect, type Script, type SimpleCommand, type Word } from "./ast";
import { ReplayBudgetError } from "./budget";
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
}

export const EXPANSION_MESSAGE = "(CyberLab) les variables et substitutions « $ » ne sont pas simulées.";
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
  if (code === "EISDIR") return "Is a directory";
  if (code === "ENOTDIR") return "Not a directory";
  if (code === "ENOSPC") return "No space left on device";
  return "No such file or directory";
}

/** Destination d'une sortie : le tube (ou la sortie de la ligne), les erreurs de la ligne, un fichier, /dev/null. */
type Target = { kind: "pipe" } | { kind: "err" } | { kind: "null" } | { kind: "file"; abs: string };

/**
 * Sorties de toute la ligne, dans l'ordre où elles apparaissent : les erreurs de chaque commande quand elle
 * s'exécute, la sortie de chaque tube quand il se termine. Chaque flux est borné à `MAX_OUTPUT`.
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

class RedirectError extends Error {}

function words(cmd: Extract<SimpleCommand, { kind: "simple" }>): Word[] {
  return [...cmd.assignments, ...cmd.words, ...cmd.redirects.map((r) => r.target)];
}

/** Variables et substitutions : pas encore simulées (toute la ligne est refusée, rien n'est exécuté). */
function usesExpansion(script: Script): boolean {
  return script.items.some((it) =>
    it.pipeline.commands.some((c) => c.kind !== "simple" || c.assignments.length > 0 || words(c).some(hasExpansion)),
  );
}

/** Mot après suppression des guillemets (les développements sont refusés avant l'exécution). */
function text(word: Word): string {
  return literalText(word) ?? word.raw;
}

/** Les messages d'erreur n'ont pas de fin de ligne : elle est ajoutée quand ils vont dans un flux (tube, fichier). */
const asStream = (s: string) => (s === "" || s.endsWith("\n") ? s : `${s}\n`);

/** Exécute une liste : `&&`/`||` selon le code de la dernière commande exécutée, `;` toujours. */
export function executeScript(env: ExecEnv, script: Script, io: ScriptIo): ExecOutput {
  if (usesExpansion(script)) {
    return { stdout: "", stderr: EXPANSION_MESSAGE, exitCode: 2, clear: false, chunks: [{ stream: "stderr", text: EXPANSION_MESSAGE }] };
  }
  const single = script.items.length === 1 ? script.items[0].pipeline.commands : [];
  const lone = single.length === 1 && single[0].kind === "simple" && single[0].redirects.length === 0 && single[0].assignments.length === 0;
  const interactive = io.interactive === true && lone;

  const out = new LineOutput();
  let status = 0;
  let stdin: string | null = io.stdin;
  for (const item of script.items) {
    if (item.op === "&&" && status !== 0) continue;
    if (item.op === "||" && status === 0) continue;
    const r = runPipeline(env, item.pipeline, stdin ?? "", out, interactive);
    stdin = null;
    out.add("stdout", r.stdout);
    status = r.exitCode;
    if (r.exitShell) break;
  }
  return out.result(status);
}

type Outcome = { stdout: string; exitCode: number; exitShell: boolean };

function runPipeline(env: ExecEnv, pipeline: Pipeline, stdin: string, out: LineOutput, interactive: boolean): Outcome {
  const subshell = pipeline.commands.length > 1;
  let input = stdin;
  let last: Outcome = { stdout: "", exitCode: 0, exitShell: false };
  pipeline.commands.forEach((cmd, i) => {
    if (cmd.kind !== "simple") throw new Error("boucle for : pas encore prise en charge");
    const toTerminal = i === pipeline.commands.length - 1;
    last = runCommand(env, cmd, input, out, { interactive, subshell, toTerminal });
    input = last.stdout;
    if (env.shouldStop?.()) throw new ReplayBudgetError();
  });
  return last;
}

/** Résout le chemin d'une redirection sur l'hôte courant. */
function resolve(env: ExecEnv, path: string): string {
  const { session } = env;
  return session.currentHost.vfs.resolve(session.cwd, path, session.home);
}

/** Ouvre un fichier en écriture (tronqué sauf `>>`), comme le shell avant de lancer la commande. */
function openWrite(env: ExecEnv, path: string, abs: string, append: boolean): Target {
  if (abs === DEV_NULL) return { kind: "null" };
  if (path === "") throw new RedirectError("bash: : No such file or directory");
  const vfs = env.session.currentHost.vfs;
  try {
    const kind = vfs.stat(abs);
    if (kind === "dir") throw new VfsError("EISDIR", abs);
    if (!append || kind === null) vfs.write(abs, "", false);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    throw new RedirectError(`bash: ${path}: ${vfsReason(e.code)}`);
  }
  return { kind: "file", abs };
}

function openRead(env: ExecEnv, path: string, abs: string): string {
  if (abs === DEV_NULL) return "";
  if (path === "") throw new RedirectError("bash: : No such file or directory");
  const host = env.session.currentHost;
  try {
    const content = host.vfs.read(abs);
    env.events.emit({ type: "file_read", host: host.ip, path: abs });
    return content;
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    throw new RedirectError(`bash: ${path}: ${vfsReason(e.code)}`);
  }
}

interface Fds {
  in: string | null;
  out: Target;
  err: Target;
}

/**
 * Applique les redirections de gauche à droite (`2>&1` copie la destination courante de la sortie 1). En cas
 * d'échec, `error` est renvoyé avec les descripteurs tels qu'ils étaient : le message va là où pointe déjà
 * la sortie d'erreur (`cat 2>/dev/null < absent` ne dit rien).
 */
function applyRedirects(env: ExecEnv, redirects: Redirect[]): { fds: Fds; error?: string } {
  const fds: Fds = { in: null, out: { kind: "pipe" }, err: { kind: "err" } };
  const dup = (fd: 1 | 2) => (fd === 1 ? fds.out : fds.err);
  const assign = (fd: 1 | 2 | "&", t: Target) => {
    if (fd === 1 || fd === "&") fds.out = t;
    if (fd === 2 || fd === "&") fds.err = t;
  };
  try {
    for (const r of redirects) {
      const target = text(r.target);
      if (r.op === "<") {
        const abs = resolve(env, target);
        // `< /dev/stdin` : l'entrée reste la même.
        if (deviceFd(abs) !== 0) fds.in = openRead(env, target, abs);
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

function runCommand(
  env: ExecEnv,
  cmd: Extract<SimpleCommand, { kind: "simple" }>,
  stdin: string,
  out: LineOutput,
  opts: { interactive: boolean; subshell: boolean; toTerminal: boolean },
): Outcome {
  const vfs = env.session.currentHost.vfs;
  let pipe = "";
  /** Écrit `content` vers `target` ; l'erreur du système de fichiers si l'écriture a échoué (disque plein…). */
  const write = (target: Target, content: string, stream: OutputChunk["stream"]): VfsError | null => {
    if (content === "") return null;
    if (target.kind === "pipe") pipe += stream === "stderr" ? asStream(content) : content;
    else if (target.kind === "err") out.add("stderr", content);
    else if (target.kind === "file") {
      try {
        vfs.write(target.abs, stream === "stderr" ? asStream(content) : content, true);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return e;
      }
    }
    return null;
  };

  const { fds, error } = applyRedirects(env, cmd.redirects);
  if (error !== undefined) {
    write(fds.err, error, "stderr");
    return { stdout: pipe, exitCode: 1, exitShell: false };
  }
  if (cmd.words.length === 0) return { stdout: "", exitCode: 0, exitShell: false };

  const argv = cmd.words.map(text);
  const name = argv[0];
  env.events.emit({ type: "command_run", name });
  const result = invoke(env, argv, fds.in ?? stdin, opts);

  let stdout = result.stdout;
  // `clear` vers le terminal : l'écran est effacé. Vers un fichier ou un tube : sa séquence d'échappement, comme bash.
  if (result.clear && fds.out.kind === "pipe" && opts.toTerminal) {
    out.reset();
    stdout = "";
  }

  let exitCode = result.exitCode;
  const failure = write(fds.out, cap(stdout), "stdout");
  if (failure) {
    exitCode = 1;
    // Vers le même fichier plein, ce message est perdu, comme dans bash.
    write(fds.err, `${name === "echo" ? "bash: echo" : name}: write error: ${vfsReason(failure.code)}`, "stderr");
  }
  if (write(fds.err, result.stderr ?? "", "stderr")) exitCode = 1;
  return { stdout: cap(pipe), exitCode, exitShell: result.exitShell === true };
}

function invoke(
  env: ExecEnv,
  argv: string[],
  stdin: string,
  opts: { interactive: boolean; subshell: boolean },
): CommandResult {
  const name = argv[0];
  const cmd = env.registry.get(name);
  if (!cmd) {
    return {
      stdout: "",
      stderr: `bash: ${name}: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles.`,
      exitCode: 127,
    };
  }
  try {
    return cmd.run({
      argv,
      stdin,
      session: env.session,
      world: env.world,
      host: env.session.currentHost,
      events: env.events,
      game: env.game,
      shouldStop: env.shouldStop,
      interactive: opts.interactive,
      subshell: opts.subshell,
    });
  } catch (e) {
    if (e instanceof ReplayBudgetError) throw e;
    console.error(e);
    return { stdout: "", stderr: `${name}: erreur interne du simulateur (CyberLab)`, exitCode: 1 };
  }
}
