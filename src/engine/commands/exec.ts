import { ReplayBudgetError, ShellClosed, UnboundShellError } from "../shell/budget";
import { LimitExceeded } from "../shell/limits";
import { checkBudget, spendWork } from "./limits";
import { programAt, SHELL_ONLY } from "./programs";
import type { CommandContext, CommandResult } from "./types";

/**
 * Commandes lancées par une autre (`find -exec`, `xargs`) : un processus à part, avec l'identité et le
 * travail de la ligne de la session ; jamais interactif (pas de mode, pas de question : ssh, su, ftp et
 * un sudo qui demande son mot de passe refusent), l'entrée standard vide (`/dev/null`, comme GNU). Une
 * commande interne du shell (`cd`, `export`…) n'est pas un programme : introuvable.
 */

/** Commandes imbriquées au plus (`xargs xargs …`, `find -exec xargs …`). */
export const MAX_EXEC_DEPTH = 8;

export type ChildOutcome =
  | { kind: "ran"; result: CommandResult }
  /** Introuvable (ou commande interne du shell). */
  | { kind: "missing" }
  /** Travail de la ligne épuisé (rien n'a été lancé). */
  | { kind: "stopped" }
  /** Trop de commandes imbriquées (rien n'a été lancé). */
  | { kind: "deep" };

/** Message d'une imbrication trop profonde. */
export const deepNotice = (tool: string) => `${tool}: (CyberLab) commandes imbriquées (find -exec, xargs) limitées à ${MAX_EXEC_DEPTH} niveaux`;

/** Lance `argv` comme programme enfant de la commande `ctx`. */
export function runChild(ctx: CommandContext, argv: string[]): ChildOutcome {
  checkBudget(ctx);
  // Le shell de la commande parente a été fermé : elle s'arrête, aucun enfant ne part plus (P7-R17).
  if (ctx.session.activeClosed) throw new ShellClosed();
  const depth = ctx.execDepth ?? 0;
  if (depth >= MAX_EXEC_DEPTH) return { kind: "deep" };
  if (!spendWork(ctx)) return { kind: "stopped" };
  // `find -exec /usr/bin/rm {} \;`, `xargs /bin/echo` : le chemin d'un programme simulé désigne la commande.
  const session0 = ctx.session;
  const program = programAt(session0.registry, ctx.host.vfs, session0.cwd, session0.home, argv[0]);
  if (program !== null) argv = [program, ...argv.slice(1)];
  const name = argv[0];
  const cmd = ctx.session.registry.get(name);
  if (!cmd || SHELL_ONLY.has(name)) return { kind: "missing" };
  ctx.events.emit({ type: "command_run", name });
  const session = ctx.session;
  const shells = session.shellDepth;
  // Processus à part : ni mode interactif, ni terminal en entrée (rm ne pose pas de question).
  const { stdinFile: _stdinFile, ...parent } = ctx;
  void _stdinFile;
  try {
    // Un niveau d'imbrication de plus (borne globale du moteur, Ruling P7-R20).
    const result = session.nest(() => cmd.run({ ...parent, argv, stdin: "", interactive: false, subshell: true, stdinTerminal: false, execDepth: depth + 1, asProgram: true }));
    // L'enfant a fermé le shell de sa commande parente (`find … -exec kill -9 $$`) : comme un SIGHUP.
    if (session.activeClosed) throw new ShellClosed();
    return { kind: "ran", result };
  } catch (e) {
    if (e instanceof ReplayBudgetError || e instanceof ShellClosed || e instanceof UnboundShellError || e instanceof LimitExceeded) throw e;
    console.error(e);
    return { kind: "ran", result: { stdout: "", stderr: `${name}: erreur interne du simulateur (CyberLab)`, exitCode: 1 } };
  } finally {
    // Un shell ouvert par l'enfant (`sudo -i` sans mot de passe) lit une entrée vide : il se termine aussitôt.
    while (session.shellDepth > shells && session.popHost() !== null);
  }
}
