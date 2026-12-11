import type { GameEvent } from "../events/eventLog";
import type { Vfs } from "./vfs";

export interface HttpRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
  form: Record<string, string>;
}

export interface HttpResponse {
  status: number;
  /** Raison affichée sur la ligne de statut, si elle diffère de la norme (nginx : « Not Allowed »). */
  reason?: string;
  headers: Record<string, string>;
  body: string;
}

export interface ServiceContext {
  host: Host;
  world: World;
  emit: (e: GameEvent) => void;
}

export interface Service {
  port: number;
  protocol: "tcp";
  name: string;
  version: string;
  handleHttp?: (req: HttpRequest, ctx: ServiceContext) => HttpResponse;
}

/**
 * Compte système d'un hôte (connexion SSH et FTP, `su`, `sudo`). `home` : dossier personnel, par défaut
 * `/root` pour root et `/home/<user>` sinon ; les clés autorisées sont lues dans `<home>/.ssh/authorized_keys`.
 * `uid`/`gid` : attribués dans l'ordre des comptes à partir de 1000 s'ils sont absents (groupe personnel
 * du même numéro) ; `groups` : groupes supplémentaires (noms, créés s'ils n'existent pas) ; `shell` :
 * `/bin/bash` par défaut. `/etc/passwd`, `/etc/group` et `/etc/shadow` sont générés depuis ces comptes.
 */
export interface Account {
  user: string;
  password: string;
  home?: string;
  uid?: number;
  gid?: number;
  groups?: string[];
  shell?: string;
}

/**
 * Processus d'une machine (`ps`, `kill`, `systemctl`). `cpu`/`mem` : pourcentages affichés par `ps`
 * (le temps CPU cumulé en est déduit) ; `tty` absent = `?` ; `service` : unité systemd (sans `.service`)
 * à laquelle il appartient. Données simples : la table se recopie (`structuredClone`) et se rejoue.
 */
export interface Proc {
  pid: number;
  ppid: number;
  user: string;
  command: string;
  startedAt: Date;
  cpu: number;
  mem: number;
  tty?: string;
  service?: string;
  /**
   * Relancé (nouveau numéro) au pas d'horloge suivant après avoir été tué, comme une tâche `cron` qui le
   * relance. `{ cron: texte }` : seulement tant qu'une ligne active d'une crontab de son utilisateur (ou
   * de `/etc/crontab`, `/etc/cron.d/*`) contient `texte`.
   */
  respawn?: true | { cron: string };
  /** Adresse d'origine d'une session (`who`, `w`, `last`). */
  from?: string;
  /** État affiché par `ps` (`STAT`), par défaut déduit (`R` au-delà de 50 % de CPU, sinon `S`). */
  stat?: string;
  /** Thread du noyau (`[kthreadd]`) : aucun signal ne l'atteint. */
  kernel?: boolean;
  /** Mémoire virtuelle et résidente (Kio) ; par défaut déduites de `mem`. */
  vsz?: number;
  rss?: number;
  /** Connexion TCP établie de ce processus (`ss`, `netstat`). */
  sock?: { local: string; lport: number; remote: string; rport: number };
  /** Arrêté (`kill -STOP`) ; `pending` : signal mortel en attente de `SIGCONT`. */
  stopped?: boolean;
  pending?: number;
}

/** Session de connexion enregistrée (`last`) : dates en millisecondes de l'horloge du monde. */
export interface LoginRecord {
  user: string;
  tty: string;
  from: string;
  login: number;
  logout?: number;
}

/** État d'une unité systemd (`systemctl`). */
export interface UnitRuntime {
  state: "active" | "inactive" | "failed";
  /** Dernier changement d'état (ms). */
  since: number;
  /** Dernier démarrage (ms), pour la durée affichée après l'arrêt. */
  activeSince?: number;
  mainPid?: number;
  /** Fin du processus principal (`code=killed, signal=KILL`). */
  exit?: string;
  /** Numéro réservé à `ExecStartPre` (processus terminé avant le principal). */
  prePid?: number;
}

/** État système d'une machine, préparé une fois (`processes.ts`) : données simples, rejouables. */
export interface HostSystem {
  /** Démarrage de la machine (ms). */
  bootedAt: number;
  /** Prochain numéro de processus (croissant, jamais réutilisé). */
  nextPid: number;
  /** Processus `respawn` tués, relancés au pas d'horloge suivant (`at` : moment de leur mort). */
  respawns: { proc: Proc; at: number; worker?: boolean }[];
  /** Dernier pas d'horloge (ms) où les relances ont été évaluées : une fois par pas au plus. */
  respawnSync?: number;
  units: Record<string, UnitRuntime>;
  /** Processus déclarés par la mission pour une unité (relancés par `systemctl start`). */
  templates: Record<string, Proc[]>;
  /** Connexions ouvertes pendant la partie (`last`, en plus de `/var/log/wtmp`). */
  logins: LoginRecord[];
}

/**
 * Fichier surveillé par la mission (Ruling P7-R28) : à la fin de chaque ligne (ou réponse à un programme)
 * qui l'a créé ou modifié (contenu ou date de modification changés), `test` reçoit son contenu ; s'il est vrai, l'événement `file_matched` (`check`)
 * est émis. `test` doit être pur et déterministe (ni horloge ni hasard) : le serveur le rejoue.
 */
export interface FileWatch {
  path: string;
  check: string;
  test: (content: string) => boolean;
  /** Émettre aussi `file_matched` quand le fichier disparaît (supprimé, déplacé ailleurs) à la fin d'une ligne. */
  absent?: boolean;
  /**
   * Nom d'un second test (Ruling P7-R33) : à la fin d'un script lancé depuis l'invite (`bash f`, `./f`,
   * `source f`), ce que le script a lui-même écrit dans le fichier — tout le contenu s'il l'a réécrit, sinon
   * seulement ce qu'il y a ajouté — passe `test` ; s'il est vrai, `file_matched` avec ce nom est émis juste
   * avant `script_ended`. Un contenu déjà là, ou écrit après la fin du script, ne compte pas.
   */
  script?: string;
}

export interface Host {
  ip: string;
  hostname: string;
  os: string;
  up: boolean;
  vfs: Vfs;
  services: Service[];
  accounts: Account[];
  /**
   * Processus déclarés par la mission ; à la préparation, la table complète de la machine (noyau,
   * systemd, services en écoute, shells du joueur) : `ps`, `kill`, `systemctl`.
   */
  processes?: Proc[];
  /** Démarrage de la machine (`uptime`, `ps`) ; par défaut quelques jours avant le début de la partie. */
  bootedAt?: Date;
  /** Crontabs des utilisateurs (`/var/spool/cron/crontabs/<user>`), écrites à la préparation. */
  cron?: Record<string, string>;
  /** État système (préparé par `processes.ts`). */
  system?: HostSystem;
  /** Fichiers dont la mission vérifie le contenu (`file_matched`). */
  watches?: FileWatch[];
}

/** `hosts` contient aussi l'attaquant (il répond au ping et apparaît dans un scan du /24). */
export interface World {
  hosts: Host[];
  attacker: Host;
  clock: () => Date;
}
