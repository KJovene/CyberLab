import type { EventLog } from "../events/eventLog";
import type { ShellSession } from "../shell/session";
import type { Host, World } from "../world/types";

export interface GameHooks {
  submitFlag(flag: string): boolean;
  requestHint(): { objectiveLabel: string; level: number; text: string } | null;
}

export interface CommandContext {
  argv: string[];
  stdin: string;
  session: ShellSession;
  world: World;
  host: Host;
  events: EventLog;
  game?: GameHooks;
  /** Rejeu serveur : vrai quand le budget de temps est dépassé (absent en jeu normal). */
  shouldStop?: () => boolean;
  /** Commande seule sur sa ligne (sans tube ni redirection) : elle peut ouvrir un mode interactif. */
  interactive?: boolean;
}

export interface CommandResult {
  stdout: string;
  stderr?: string;
  exitCode: number;
  clear?: boolean;
}

export interface Command {
  name: string;
  /** Une ligne, en français. */
  summary: string;
  /** Aide détaillée, en français. */
  manual: string;
  run(ctx: CommandContext): CommandResult;
}
