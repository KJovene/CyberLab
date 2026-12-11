import type { EventLog } from "../events/eventLog";
import type { ShellSession } from "../shell/session";
import type { Host, World } from "../world/types";
import type { ManPage } from "./manpage";

export interface GameHooks {
  submitFlag(flag: string): boolean;
  /**
   * Message de `submit` tant que la mission n'accepte pas encore de réponse (Ruling P7-R31), le même quelle que
   * soit la valeur proposée ; `null` : réponse acceptée (juste ou fausse).
   */
  submitGate?(): string | null;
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
  /**
   * Commande seule sur une ligne tapée à l'invite (sans `;`, `&&`, `||`, tube, redirection ni affectation) :
   * elle peut ouvrir un mode interactif. Sinon, une commande interactive refuse (`aloneOnLine`).
   */
  interactive?: boolean;
  /** Maillon d'un tube de plusieurs commandes : exécuté dans un sous-shell (`exit` n'y ferme rien). */
  subshell?: boolean;
  /** L'entrée standard est le terminal (ni tube, ni redirection `<`, ni `find -exec`). */
  stdinTerminal?: boolean;
  /** L'entrée standard vient d'une redirection `<` d'un fichier ordinaire (`fstat` : sa taille en octets). */
  stdinFile?: { size: number };
  /** Commandes imbriquées en cours (`find -exec`, `xargs`) au-dessus de celle-ci (`MAX_EXEC_DEPTH`). */
  execDepth?: number;
  /**
   * Lancée comme programme (`sudo`, `xargs`, `find -exec`) et non par le shell : une commande qui est
   * aussi une commande interne de bash (`kill`) a alors les messages du programme (procps).
   */
  asProgram?: boolean;
  /** Maillon d'un tube : texte de chaque commande du tube et place de celle-ci (`ps` les montre). */
  pipeline?: { index: number; count: number; text(k: number): string };
}

export interface CommandResult {
  stdout: string;
  stderr?: string;
  exitCode: number;
  clear?: boolean;
  /** Le shell qui exécute la ligne se termine (`exit`) : la suite de la ligne n'est pas exécutée. */
  exitShell?: boolean;
}

export interface Command {
  name: string;
  /** Une ligne, en français. */
  summary: string;
  /** Page de manuel, en français (`man`, `--help`). */
  manual: ManPage;
  run(ctx: CommandContext): CommandResult;
  /**
   * Vrai quand cette invocation ouvre un shell ou un mode interactif (`su`, `ssh`, `sudo -i`…) : elle ne
   * se lance que seule sur sa ligne (P7-R19) et, sinon, refuse sans rien démarrer.
   */
  opensShell?(argv: string[]): boolean;
  /**
   * Lancée seulement par l'interface (scripts de la bibliothèque : `python fichier`) : le moteur la refuse
   * toujours, rien ne démarre (sudo ne change donc pas d'identité pour elle).
   */
  interfaceOnly?: boolean;
}
