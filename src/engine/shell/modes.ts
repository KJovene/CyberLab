import type { Cred } from "../world/perm";
import type { Host, LoginRecord } from "../world/types";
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

/**
 * Shell ouvert : l'attaquant au départ, puis chaque connexion `ssh` réussie et chaque `su` (ou `sudo -i`,
 * `sudo -s`), qu'`exit` referme.
 */
export interface HostFrame {
  host: Host;
  user: string;
  home: string;
  cwd: string;
  /** Numéro d'inode du dossier courant au dernier `cd` (retrouvé après un `mv` du dossier, comme le noyau). */
  cwdIno?: number;
  /** Nom tapé pour se connecter (`Connection to <label> closed.`). */
  label: string;
  /** Identité du shell (uid, gid, groupes de l'utilisateur sur cette machine). */
  cred: Cred;
  /** Masque des droits des fichiers créés (`umask`), 022 au départ. */
  umask: number;
  /** Comment le shell a été ouvert : connexion (`ssh`, machine du joueur) ou changement d'utilisateur. */
  via: "login" | "su";
  /** Shell de connexion ouvert par `su -` ou `sudo -i` : `exit` y affiche `logout`. */
  loginShell?: boolean;
  /**
   * Dernière authentification réussie de `sudo` dans ce shell, par uid de l'utilisateur qui l'a lancé
   * (ms de l'horloge du monde) : comme les fichiers d'horodatage de sudo, propres à chaque utilisateur.
   */
  sudoAt?: Map<number, number>;
  /** Variables du shell de cette session (ordre d'insertion = ordre affiché par `env`). */
  env: Map<string, string>;
  /** Variables exportées (visibles par `env`) ; un nom peut y être sans valeur (`declare -x OLDPWD`). */
  exported: Set<string>;
  /** Numéro du processus du shell (`$$`), absent si la table de la machine était pleine. */
  pid?: number;
  /** Terminal du shell (`pts/0`) : `ps` sans option, `tty`. */
  tty?: string;
  /**
   * Processus ouverts avec ce shell, sur chaque machine (client ssh d'origine, sshd de la session,
   * su/sudo, le shell lui-même) : ils disparaissent à sa fermeture ; en tuer un ferme ce shell.
   */
  procs?: FrameProc[];
  /** Connexion enregistrée pour `last` (ssh), close à la fermeture. */
  login?: LoginRecord;
  /** Fermé par un signal (processus de la session tué) : une commande qui y tournait s'arrête (`ShellClosed`). */
  closed?: boolean;
}

/** Processus d'un shell ouvert et son rôle (ce qui se passe quand il est tué). */
export interface FrameProc {
  host: Host;
  pid: number;
  role: "terminal" | "client" | "sshd" | "launcher" | "shell";
}

/** Sortie d'une ligne traitée par un mode. */
export function modeOutput(stdout = "", stderr = "", exitCode = 0): ExecOutput {
  return { stdout, stderr, exitCode, clear: false };
}
