/**
 * Événements du monde simulé : les missions valident leurs objectifs sur eux, jamais sur le texte des
 * commandes.
 *
 * Contrat des événements de fichiers (Ruling P7-R7) — `host` : IP de la machine, `path` : chemin absolu
 * tel que la commande l'a résolu (liens non résolus), un événement par nœud :
 * - `file_read` : contenu lu par une commande ou une redirection `<` (`cat`, `less`, `grep` — chaque
 *   fichier lu par `grep -r` —, `sort`, `diff`, `sed`, `awk` — programme de `-f` compris —, `sha256sum` et
 *   chaque fichier vérifié par `-c`, `cp` pour chaque fichier source qu'il lit…). `file` (qui ne regarde que
 *   la signature) n'en émet pas.
 * - `file_created` : nœud qui n'existait pas (fichier, dossier, lien) : `mkdir`, `touch`, `>`, `tee`,
 *   `cp`, `ln -s`, et chaque nœud d'un sous-arbre déplacé par `mv`, à son nouveau chemin.
 * - `file_modified` : nœud existant réécrit, complété ou remplacé : `>` et `tee` (troncature à
 *   l'ouverture), `>>` et `tee -a` (écriture non vide), `touch`, `cp` sur un fichier existant, cible
 *   remplacée par `mv`, `ln -sf`, `cp -r` d'un lien, fichier remplacé par `sed -i` (même sans changement
 *   de contenu : GNU le réécrit ; son fichier temporaire, aussitôt renommé, n'en émet pas).
 * - `file_deleted` : chaque nœud retiré : `rm` (`-r` : contenu puis dossier), `rmdir`, `find -delete`, et
 *   chaque nœud d'un sous-arbre déplacé par `mv`, à son ancien chemin.
 * Une écriture dans un fichier spécial (`/dev/null`, aussi par un lien) ne crée ni ne modifie rien : aucun
 * événement. Une seule émission par nœud et par opération.
 *
 * Mémoire bornée :
 * - un événement identique au précédent (même type, même contenu) n'est pas ajouté (Ruling P7-R9) : les
 *   objectifs ne testent que la présence et l'ordre d'événements distincts. Les `command_run` intercalés
 *   ne comptent pas (`for …; do echo x >> f; done` : un seul `file_modified`). Sauf `hint_used`, que le
 *   score compte (`MissionRun.hintsUsed`) : chaque indice demandé reste journalisé.
 * - `command_run` : au plus `MAX_COMMAND_RUN_EVENTS` par journal (Ruling P7-R8 ; aucune mission ne s'en sert).
 * - au plus `MAX_EVENTS` événements ordinaires par partie (Ruling P7-R10) : au-delà, ils sont ignorés,
 *   `full()` est vrai, et le shell interrompt la ligne puis refuse les suivantes (`EVENT_LIMIT_MESSAGE`),
 *   sauf une commande de jeu seule (`submit`, `hint`). Chaque événement gardé dépense aussi une unité du
 *   travail de la ligne (`ShellSession`).
 * - `flag_submitted` et `hint_used` ne sont jamais ignorés ni fusionnés : le score et la capture en
 *   dépendent, et leur nombre est borné par celui des actions journalisées (`MAX_ACTIONS`). Ils ne
 *   comptent pas dans `MAX_EVENTS`.
 */
export type GameEvent =
  | { type: "command_run"; name: string }
  | { type: "file_read"; host: string; path: string }
  | { type: "file_created"; host: string; path: string }
  | { type: "file_modified"; host: string; path: string }
  | { type: "file_deleted"; host: string; path: string }
  /**
   * Fichier recopié par `cp` (`cp -r` : chaque fichier) : émis juste après la lecture de `from` et l'écriture
   * de `to`. Une mission distingue ainsi une copie d'un affichage.
   */
  | { type: "file_copied"; host: string; from: string; to: string }
  /**
   * Fichier surveillé par la mission (`Host.watches`, Ruling P7-R28) dont le contenu, à la fin de la ligne
   * qui l'a écrit (contenu ou date de modification changés : une réécriture à l'identique compte), vérifie le
   * test `check`.
   */
  | { type: "file_matched"; host: string; path: string; check: string }
  | { type: "host_discovered"; host: string }
  /**
   * `ping` envoyé à une adresse (nom résolu, ou adresse IPv4 tapée) : `replied`, la machine a répondu. Émis pour
   * chaque appel, avant le `host_discovered` d'une réponse ; un nom inconnu (« Name or service not known ») n'en
   * émet pas.
   */
  | { type: "ping_sent"; host: string; replied: boolean }
  | { type: "port_discovered"; host: string; port: number }
  | {
      type: "http_request";
      host: string;
      port: number;
      method: string;
      path: string;
      status: number;
    }
  /** `method` (ssh) : méthode acceptée par sshd, comme dans son journal (« Accepted publickey/password for… »). */
  | { type: "login_success"; host: string; service: string; user: string; method?: "password" | "publickey" }
  /** `chmod`, `chown`, `chgrp` réussis : nouvel état du fichier (mode 07777, noms du propriétaire et du groupe). */
  | { type: "perm_changed"; host: string; path: string; mode: number; owner: string; group: string }
  /** Changement d'utilisateur réussi (`su`, `sudo`) sur la machine `host`. */
  | { type: "user_switched"; host: string; from: string; to: string; via: "su" | "sudo" }
  /**
   * Processus terminé par un signal envoyé par le joueur (`kill`, `pkill`) : un événement par processus
   * visé qui en meurt (`signal` : nom sans `SIG`, `TERM`, `KILL`…). Un signal ignoré (shell et `TERM`,
   * init, threads du noyau), un arrêt (`STOP`) ou un rechargement (`HUP` d'un service) n'en émet pas ;
   * les processus emportés avec lui (reste d'un service, shells fermés) non plus.
   */
  | { type: "process_killed"; host: string; pid: number; command: string; signal: string }
  /**
   * Processus tué puis relancé (`Proc.respawn`) au pas d'horloge suivant sa mort, évalué au début de chaque
   * ligne (ou réponse à un programme) : `respawn: true`, toujours (tant que le démon cron tourne) ;
   * `respawn: { cron }`, tant qu'une tâche d'une crontab (`cronLineRuns` : ni commentaire ni réglage) le lance.
   * Nouveau numéro (`pid`), même commande et même utilisateur. Les ouvriers d'un service relancés par leur
   * maître n'en émettent pas.
   */
  | { type: "process_respawned"; host: string; pid: number; command: string; user: string }
  /**
   * Unité systemd dont l'état change (`service` : nom sans `.service`) : `systemctl start|stop|restart`
   * (root), ou processus principal tué (`killed` ; `state` final : `inactive`, `failed`, ou `active` si
   * systemd l'a relancée). `systemctl start` d'une unité déjà active ou `stop` d'une unité arrêtée n'en
   * émettent pas.
   */
  | {
      type: "service_changed";
      host: string;
      service: string;
      action: "start" | "stop" | "restart" | "killed";
      state: "active" | "inactive" | "failed";
    }
  /**
   * Script exécuté (`bash f`, `sh f`, `./f`, `source f`, `. f`) : chemin absolu du fichier, utilisateur qui
   * l'exécute, machine (IP).
   */
  | { type: "script_run"; host: string; path: string; user: string }
  /**
   * Fin d'un script (même s'il s'arrête sur une erreur ou une borne) : ferme le `script_run` de même chemin
   * (les scripts s'imbriquent : chaque fin ferme le dernier ouvert). Entre les deux, les événements viennent du
   * script ; une mission sait ainsi si un fichier a été écrit par un script ou depuis l'invite.
   */
  | { type: "script_ended"; host: string; path: string; user: string }
  | { type: "flag_submitted"; correct: boolean }
  | { type: "hint_used"; objectiveId: string; level: number };

/** Même type et même contenu (les événements sont des objets plats). */
function sameEvent(a: GameEvent, b: GameEvent): boolean {
  if (a.type !== b.type) return false;
  const ka = Object.keys(a) as (keyof GameEvent)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
}

/** Événements gardés par partie au plus (Ruling P7-R10). */
export const MAX_EVENTS = 200_000;
/** Message de la ligne interrompue, puis de chaque ligne refusée, quand le journal est plein. */
export const EVENT_LIMIT_MESSAGE = "(CyberLab) trop d'événements dans cette partie : recommence la mission";

/** Jamais ignorés ni fusionnés (capture et score) ; bornés par le nombre d'actions journalisées. */
const PROTECTED = new Set<GameEvent["type"]>(["flag_submitted", "hint_used"]);

/** Événements `command_run` gardés par journal : les suivants sont ignorés (mémoire bornée). */
export const MAX_COMMAND_RUN_EVENTS = 10_000;

export class EventLog {
  private events: GameEvent[] = [];
  private listeners = new Set<(e: GameEvent) => void>();
  private commandRuns = 0;
  /** Événements ordinaires gardés (tous sauf `PROTECTED`), bornés par `MAX_EVENTS`. */
  private ordinary = 0;
  /** Dernier événement gardé autre que `command_run` (comparé au suivant, P7-R9). */
  private lastOther: GameEvent | undefined;

  emit(e: GameEvent): void {
    const kept = PROTECTED.has(e.type);
    if (!kept) {
      if (this.ordinary >= MAX_EVENTS) return;
      const previous = e.type === "command_run" ? this.events[this.events.length - 1] : this.lastOther;
      if (previous !== undefined && sameEvent(previous, e)) return;
      if (e.type === "command_run" && ++this.commandRuns > MAX_COMMAND_RUN_EVENTS) return;
      this.ordinary++;
    }
    if (e.type !== "command_run") this.lastOther = e;
    this.events.push(e);
    for (const fn of [...this.listeners]) fn(e);
  }

  /** Le journal contient `MAX_EVENTS` événements ordinaires : les suivants seront ignorés. */
  full(): boolean {
    return this.ordinary >= MAX_EVENTS;
  }

  all(): readonly GameEvent[] {
    return this.events;
  }

  some(pred: (e: GameEvent) => boolean): boolean {
    return this.events.some(pred);
  }

  subscribe(fn: (e: GameEvent) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}
