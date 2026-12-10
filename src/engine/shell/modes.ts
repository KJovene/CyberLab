import type { Host } from "../world/types";
import type { ExecOutput, ShellSession } from "./session";

/**
 * Mode interactif du shell : un programme qui lit lui-même les lignes tapées (question oui/non de ssh,
 * `password:`, invite `ftp>`). Tant qu'un mode est empilé, chaque ligne (vide comprise) lui est passée au
 * lieu d'être interprétée par le shell, et n'entre pas dans l'historique. Chaque ligne reste une action
 * `cmd` de la partie : le rejeu repasse par les mêmes modes.
 */
export interface ShellMode {
  /** Invite affichée devant la saisie. */
  prompt(): string;
  /** Saisie masquée (mot de passe) : ni affichée, ni gardée dans le transcript. Peut changer d'une ligne à l'autre. */
  readonly masked?: boolean;
  /** Traite une ligne ; le mode se retire lui-même (`session.popMode()`) quand le programme se termine. */
  handle(line: string, session: ShellSession): ExecOutput;
  /**
   * Ctrl+C. Absent : le mode est retiré (le programme est interrompu), code 130. Présent : le mode décide
   * (rester empilé, comme `ftp>`, ou se retirer).
   */
  onInterrupt?(): ExecOutput;
}

/** Session ouverte sur un hôte : l'attaquant au départ, puis chaque connexion `ssh` réussie. */
export interface HostFrame {
  host: Host;
  user: string;
  home: string;
  cwd: string;
  /** Nom tapé pour se connecter (`Connection to <label> closed.`). */
  label: string;
  /** Variables du shell de cette session (ordre d'insertion = ordre affiché par `env`). */
  env: Map<string, string>;
  /** Variables exportées (visibles par `env`) ; un nom peut y être sans valeur (`declare -x OLDPWD`). */
  exported: Set<string>;
}

/** Sortie d'une ligne traitée par un mode. */
export function modeOutput(stdout = "", stderr = "", exitCode = 0): ExecOutput {
  return { stdout, stderr, exitCode, clear: false };
}
