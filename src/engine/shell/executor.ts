import type { CommandRegistry } from "../commands/registry";
import type { CommandResult, GameHooks } from "../commands/types";
import type { EventLog } from "../events/eventLog";
import { MAX_OUTPUT } from "../limits";
import type { World } from "../world/types";
import { VfsError } from "../world/vfs";
import { hasExpansion, literalText, type Pipeline, type Redirect, type Script, type SimpleCommand, type Word } from "./ast";
import { ReplayBudgetError } from "./budget";
import type { ExecOutput, ShellSession } from "./session";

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
export const DEV_NULL = "/dev/null";
const TRUNCATED = "\n(CyberLab) sortie tronquée à 1 Mio\n";

export function cap(text: string): string {
  return text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) + TRUNCATED : text;
}

/** Destination d'une sortie : le tube (ou la sortie de la ligne), les erreurs de la ligne, un fichier, /dev/null. */
type Target = { kind: "pipe" } | { kind: "err" } | { kind: "null" } | { kind: "file"; abs: string };

/** Sorties accumulées pour toute la ligne (les erreurs : une entrée par message, sans fin de ligne). */
interface Sink {
  stderr: string[];
  clear: boolean;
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

function pushErr(sink: Sink, msg: string | undefined): void {
  if (msg) sink.stderr.push(msg.replace(/\n$/, ""));
}

/** Exécute une liste : `&&`/`||` selon le code de la dernière commande exécutée, `;` toujours. */
export function executeScript(env: ExecEnv, script: Script, io: ScriptIo): ExecOutput {
  if (usesExpansion(script)) return { stdout: "", stderr: EXPANSION_MESSAGE, exitCode: 2, clear: false };
  const single = script.items.length === 1 ? script.items[0].pipeline.commands : [];
  const lone = single.length === 1 && single[0].kind === "simple" && single[0].redirects.length === 0 && single[0].assignments.length === 0;
  const interactive = io.interactive === true && lone;

  const sink: Sink = { stderr: [], clear: false };
  let stdout = "";
  let status = 0;
  let stdin: string | null = io.stdin;
  for (const item of script.items) {
    if (item.op === "&&" && status !== 0) continue;
    if (item.op === "||" && status === 0) continue;
    const r = runPipeline(env, item.pipeline, stdin ?? "", sink, interactive);
    stdin = null;
    stdout = cap(stdout + r.stdout);
    status = r.exitCode;
    if (r.exitShell) break;
  }
  return { stdout, stderr: sink.stderr.join("\n"), exitCode: status, clear: sink.clear };
}

function runPipeline(
  env: ExecEnv,
  pipeline: Pipeline,
  stdin: string,
  sink: Sink,
  interactive: boolean,
): { stdout: string; exitCode: number; exitShell: boolean } {
  const subshell = pipeline.commands.length > 1;
  let input = stdin;
  let last = { stdout: "", exitCode: 0, exitShell: false };
  for (const cmd of pipeline.commands) {
    if (cmd.kind !== "simple") throw new Error("boucle for : pas encore prise en charge");
    last = runCommand(env, cmd, input, sink, { interactive, subshell });
    input = last.stdout;
    if (env.shouldStop?.()) throw new ReplayBudgetError();
  }
  return last;
}

/** Ouvre un fichier en écriture (tronqué sauf `>>`), comme le shell avant de lancer la commande. */
function openWrite(env: ExecEnv, path: string, append: boolean): Target {
  const { session } = env;
  const host = session.currentHost;
  const abs = host.vfs.resolve(session.cwd, path, session.home);
  if (abs === DEV_NULL) return { kind: "null" };
  try {
    if (!append || host.vfs.stat(abs) === null) host.vfs.write(abs, "", false);
    else if (host.vfs.stat(abs) === "dir") throw new VfsError("EISDIR", abs);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    const reason = e.code === "EISDIR" ? "Is a directory" : e.code === "ENOTDIR" ? "Not a directory" : "No such file or directory";
    throw new RedirectError(`bash: ${path}: ${reason}`);
  }
  return { kind: "file", abs };
}

function openRead(env: ExecEnv, path: string): string {
  const { session, events } = env;
  const host = session.currentHost;
  const abs = host.vfs.resolve(session.cwd, path, session.home);
  if (abs === DEV_NULL) return "";
  try {
    const content = host.vfs.read(abs);
    events.emit({ type: "file_read", host: host.ip, path: abs });
    return content;
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    const reason = e.code === "EISDIR" ? "Is a directory" : e.code === "ENOTDIR" ? "Not a directory" : "No such file or directory";
    throw new RedirectError(`bash: ${path}: ${reason}`);
  }
}

interface Fds {
  in: string | null;
  out: Target;
  err: Target;
}

/** Applique les redirections de gauche à droite (`2>&1` copie la destination courante de la sortie 1). */
function applyRedirects(env: ExecEnv, redirects: Redirect[]): Fds {
  const fds: Fds = { in: null, out: { kind: "pipe" }, err: { kind: "err" } };
  for (const r of redirects) {
    const target = text(r.target);
    if (r.op === "<") {
      fds.in = openRead(env, target);
    } else if (r.op === ">&") {
      if (target === "1" || target === "2") {
        const copy = target === "1" ? fds.out : fds.err;
        if (r.fd === 2) fds.err = copy;
        else fds.out = copy;
      } else if (/^\d+$/.test(target) || target === "-") {
        throw new RedirectError(`(CyberLab) la redirection « >&${target} » n'est pas simulée.`);
      } else if (r.fd === 1) {
        // `>&fichier` : comme `&>fichier`.
        const file = openWrite(env, target, false);
        fds.out = file;
        fds.err = file;
      } else {
        throw new RedirectError(`bash: ${target}: ambiguous redirect`);
      }
    } else {
      const file = openWrite(env, target, r.op === ">>");
      if (r.fd === 1 || r.fd === "&") fds.out = file;
      if (r.fd === 2 || r.fd === "&") fds.err = file;
    }
  }
  return fds;
}

function runCommand(
  env: ExecEnv,
  cmd: Extract<SimpleCommand, { kind: "simple" }>,
  stdin: string,
  sink: Sink,
  opts: { interactive: boolean; subshell: boolean },
): { stdout: string; exitCode: number; exitShell: boolean } {
  let fds: Fds;
  try {
    fds = applyRedirects(env, cmd.redirects);
  } catch (e) {
    if (!(e instanceof RedirectError)) throw e;
    sink.stderr.push(e.message);
    return { stdout: "", exitCode: 1, exitShell: false };
  }
  if (cmd.words.length === 0) return { stdout: "", exitCode: 0, exitShell: false };

  const argv = cmd.words.map(text);
  const name = argv[0];
  const { session, events } = env;
  events.emit({ type: "command_run", name });
  const result = invoke(env, argv, fds.in ?? stdin, opts);
  if (result.clear) sink.clear = true;

  let pipe = "";
  let exitCode = result.exitCode;
  const write = (target: Target, content: string, isErr: boolean) => {
    if (content === "") return;
    if (target.kind === "pipe") pipe += content;
    else if (target.kind === "err") pushErr(sink, content);
    else if (target.kind === "file") {
      try {
        session.currentHost.vfs.write(target.abs, content, true);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        const reason = e.code === "ENOSPC" ? "No space left on device" : "No such file or directory";
        if (!isErr) sink.stderr.push(`${name === "echo" ? "bash: echo" : name}: write error: ${reason}`);
        exitCode = 1;
      }
    }
  };
  write(fds.out, cap(result.stdout), false);
  const err = result.stderr ?? "";
  // Les messages d'erreur des commandes n'ont pas de fin de ligne : elle est ajoutée s'ils vont dans un flux.
  write(fds.err, err === "" || fds.err.kind === "err" || err.endsWith("\n") ? err : `${err}\n`, true);
  return { stdout: cap(pipe), exitCode, exitShell: result.exitShell === true };
}

function invoke(env: ExecEnv, argv: string[], stdin: string, opts: { interactive: boolean; subshell: boolean }): CommandResult {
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
