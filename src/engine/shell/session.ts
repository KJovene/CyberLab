import type { CommandRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import { EVENT_LIMIT_MESSAGE, type EventLog } from "../events/eventLog";
import { ROOT, type Cred } from "../world/perm";
import type { Host, World } from "../world/types";
import type { Vfs } from "../world/vfs";
import { ensureAccount, prepareWorld } from "../world/users";
import { addProc, freePts, prepareSystems, procTable, recordLogin, removeProcs, unitMainPid } from "../world/processes";
import { MAX_LINE_WORK } from "../limits";
import { TEXT_BYTES_PER_WORK } from "../commands/textio";
import { ReplayBudgetError, ShellClosed, UnboundShellError } from "./budget";
import { LimitExceeded, limitMessage, MAX_NESTING, NESTING_WHAT } from "./limits";
import type { FrameProc, HostFrame, ShellMode } from "./modes";
import type { Script } from "./ast";
import { cap, executeScript, type ScriptIo } from "./executor";
import { expandHistory } from "./expand";
import { parseScript } from "./parser";

/** Morceau de sortie, dans l'ordre d'affichage. */
export interface OutputChunk {
  stream: "stdout" | "stderr";
  /** Texte ; pour `stderr`, sans fin de ligne finale (messages séparés par `\n`), comme `ExecOutput.stderr`. */
  text: string;
}

export interface ExecOutput {
  /** Toute la sortie standard de la ligne (dérivée de `chunks` quand ils sont présents). */
  stdout: string;
  /** Toutes les erreurs de la ligne, séparées par `\n` (dérivées de `chunks` quand ils sont présents). */
  stderr: string;
  exitCode: number;
  clear: boolean;
  /** Présent (vrai) quand la saisie suivante est masquée (mot de passe) : champ `type="password"`. */
  masked?: boolean;
  /**
   * Sorties et erreurs dans l'ordre où les commandes de la ligne les ont produites. Avec `clear`, seulement
   * ce qui suit l'effacement. Absent (modes interactifs) : la sortie, puis les erreurs (`outputChunks`).
   */
  chunks?: OutputChunk[];
}

/** Morceaux à afficher, dans l'ordre : `chunks`, ou à défaut la sortie puis les erreurs. */
export function outputChunks(out: ExecOutput): OutputChunk[] {
  if (out.chunks) return out.chunks;
  const chunks: OutputChunk[] = [];
  if (out.stdout !== "") chunks.push({ stream: "stdout", text: out.stdout });
  if (out.stderr !== "") chunks.push({ stream: "stderr", text: out.stderr });
  return chunks;
}

const EMPTY: ExecOutput = { stdout: "", stderr: "", exitCode: 0, clear: false };

/** Refus d'une ligne qui aurait lu une identité hors de son shell (P7-R18, hors tests). */
const UNBOUND_MESSAGE = "(CyberLab) erreur interne du simulateur : commande arrêtée (shell introuvable). Recommence la commande.";

/**
 * Erreur inattendue du simulateur pendant une ligne (défense en profondeur, Ruling P7-R20) : la ligne
 * s'arrête avec ce message mais reste journalisée, son rejeu suit le même chemin.
 */
export const INTERNAL_LINE_MESSAGE = "bash: (CyberLab) erreur interne du simulateur : ligne arrêtée.";

export const DEFAULT_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

/** Ligne réduite à une commande de jeu (`submit …`, `hint`), sans tube, liste, redirection ni substitution. */
function loneGameCommand(line: string): boolean {
  const parsed = parseScript(line);
  if (!parsed.ok || parsed.script.items.length !== 1) return false;
  const cmds = parsed.script.items[0].pipeline.commands;
  if (cmds.length !== 1 || cmds[0].kind !== "simple") return false;
  const c = cmds[0];
  // Mots littéraux seulement : aucune substitution ne lance d'autre commande.
  const literal = c.words.every((w) => !/[`$]/.test(w.raw));
  return literal && c.redirects.length === 0 && c.assignments.length === 0 && ["submit", "hint"].includes(c.words[0]?.raw ?? "");
}

/** Environnement d'un shell qui démarre (connexion) : variables exportées, `OLDPWD` exportée sans valeur. */
function initialEnv(f: { host: Host; user: string; home: string; cwd: string }): { env: Map<string, string>; exported: Set<string> } {
  const env = new Map<string, string>([
    ["HOME", f.home],
    ["USER", f.user],
    ["LOGNAME", f.user],
    ["PWD", f.cwd],
    ["PATH", DEFAULT_PATH],
    ["SHELL", "/bin/bash"],
    ["HOSTNAME", f.host.hostname],
    ["TERM", "xterm-256color"],
    ["LANG", "C.UTF-8"],
  ]);
  return { env, exported: new Set([...env.keys(), "OLDPWD"]) };
}

/** Travail restant d'une ligne ; `vfs`/`mark` : composants de chemin déjà comptés sur cette machine. */
export interface LineWork {
  left: number;
  vfs?: Vfs;
  mark?: number;
}

/** État d'un shell recopié par un sous-shell (`$(…)`, maillon d'un tube) : rien n'en ressort. */
export interface ShellState {
  /** Shell copié : l'état lui est rendu même si des shells ont été fermés entre-temps (`kill -9 $$ | cat`). */
  frame?: HostFrame;
  cwd: string;
  cwdIno?: number;
  umask: number;
  env: Map<string, string>;
  exported: Set<string>;
  lastStatus: number;
}

export class ShellSession {
  readonly world: World;
  readonly events: EventLog;
  readonly registry: CommandRegistry;
  private game?: GameHooks;
  private readonly shouldStop?: () => boolean;
  /** Pile des shells ouverts : l'attaquant en bas, chaque `ssh` réussi et chaque `su` au-dessus. */
  private readonly frames: HostFrame[];
  /** Shells des commandes en cours (`bind`, Ruling P7-R17). */
  private readonly bound: HostFrame[] = [];
  /** Lignes (ou Ctrl+C) en cours de traitement : pendant ce temps, lire l'identité exige un shell lié. */
  private executing = 0;
  /** Session de test : une lecture hors shell lié lève `UnboundShellError` au lieu d'être refusée. */
  readonly strictBinding: boolean;
  /** Shell où chaque mode interactif a été ouvert : ses saisies s'y exécutent (P7-R18). */
  private readonly modeFrames = new WeakMap<ShellMode, HostFrame>();
  /** Identités imposées le temps d'une commande (`sudo commande`). */
  private readonly overrides: Cred[] = [];
  /** Pile des modes interactifs (le dernier reçoit les lignes). */
  private readonly modes: ShellMode[] = [];
  /** Historique de la partie (partagé entre les hôtes) ; les lignes lues par un mode n'y entrent pas. */
  history: string[] = [];
  /** `$?` : code de sortie de la dernière commande. */
  lastStatus = 0;
  /**
   * Travail de fichiers restant pour la ligne en cours (nœuds parcourus par `find`, `cp -r`, `rm -r`,
   * `du`, `tree`, commandes lancées par `find -exec`…) : renouvelé à chaque ligne, partagé par les
   * commandes et scripts qu'elle lance (`spendWork`).
   */
  work: LineWork = { left: MAX_LINE_WORK };
  /** Ligne en cours : commande de jeu seule exécutée malgré le journal plein (P7-R10). */
  gameLineAtCap = false;
  /** Scripts en cours d'exécution (une ligne tapée, puis les scripts qu'elle lance). */
  private running = 0;
  /** Niveaux d'imbrication en cours, tous chemins récursifs confondus (`nest`, Ruling P7-R20). */
  private nesting = 0;

  /**
   * Exécute `fn` un niveau plus bas (script, `bash -c`, `source`, `$(…)`, `for`, commande lancée par
   * `xargs`, `find -exec` ou `sudo`) : au-delà de `MAX_NESTING`, toute la ligne s'arrête (`LimitExceeded`),
   * de la même façon au navigateur et au rejeu, bien avant la limite de la pile JavaScript.
   */
  nest<T>(fn: () => T): T {
    if (this.nesting >= MAX_NESTING) throw new LimitExceeded(limitMessage(NESTING_WHAT, MAX_NESTING));
    this.nesting++;
    try {
      return fn();
    } finally {
      this.nesting--;
    }
  }

  constructor(opts: { world: World; events: EventLog; registry: CommandRegistry; game?: GameHooks; shouldStop?: () => boolean; strictBinding?: boolean }) {
    this.strictBinding = opts.strictBinding === true;
    this.shouldStop = opts.shouldStop;
    this.world = opts.world;
    this.events = opts.events;
    this.registry = opts.registry;
    this.game = opts.game;
    const attacker = opts.world.attacker;
    // Chaque événement gardé coûte au travail de la ligne (P7-R10 : une ligne n'en émet pas sans fin).
    opts.events.subscribe(() => {
      this.work.left--;
    });
    prepareWorld(opts.world);
    prepareSystems(opts.world);
    const start = { host: attacker, user: "recrue", home: "/home/recrue", cwd: "/home/recrue", label: attacker.ip };
    const cred = ensureAccount(attacker, "recrue") ?? { uid: 1000, gid: 1000, groups: [1000], user: "recrue" };
    this.frames = [{ ...start, cred, umask: 0o022, via: "login", ...initialEnv(start), ...this.terminalProcs(attacker) }];
    // Contenu de départ des fichiers surveillés : seul un changement sera testé.
    this.checkWatches(false);
  }

  /** Terminal du joueur sur sa machine : l'émulateur de terminal et son shell (`pts/0`). */
  private terminalProcs(host: Host): Pick<HostFrame, "pid" | "tty" | "procs"> {
    const now = this.world.clock();
    procTable(host, now.getTime());
    const tty = freePts(host);
    const term = addProc(host, { ppid: 1, user: "recrue", command: "/usr/bin/qterminal", startedAt: now, cpu: 0.3, mem: 4.4, stat: "Sl", vsz: 427016, rss: 89404 });
    const shell = addProc(host, { ppid: term?.pid ?? 1, user: "recrue", command: "bash", tty, startedAt: now, cpu: 0, mem: 0.2, stat: "Ss", vsz: 9128, rss: 5376 });
    const procs: FrameProc[] = [];
    if (term) procs.push({ host, pid: term.pid, role: "terminal" });
    if (shell) procs.push({ host, pid: shell.pid, role: "shell" });
    return { pid: shell?.pid, tty, procs };
  }

  /**
   * Processus d'un nouveau shell : connexion ssh (client sur la machine d'origine ; sshd de la session,
   * terminal `pts/N` et `-bash` sur la cible, connexion notée pour `last`) ou changement d'utilisateur
   * (`su`/`sudo` en root puis le shell, sur le même terminal).
   */
  private shellProcs(
    frame: Pick<HostFrame, "host" | "user" | "via" | "loginShell">,
    launcher: string,
    port: number,
  ): Pick<HostFrame, "pid" | "tty" | "procs" | "login"> {
    const below = this.frame;
    const now = this.world.clock();
    const ms = now.getTime();
    const host = frame.host;
    procTable(host, ms);
    procTable(below.host, ms);
    const procs: FrameProc[] = [];
    const base = { startedAt: now, cpu: 0, mem: 0.3 };
    if (frame.via === "login") {
      const origin = below.host;
      const client = addProc(origin, { ...base, ppid: below.pid ?? 1, user: this.cred.user, command: launcher, tty: below.tty, stat: "S+", vsz: 17508, rss: 7744 });
      const tty = freePts(host);
      const eport = 32768 + (((client?.pid ?? 0) * 7919) % 28232);
      if (client) {
        client.sock = { local: origin.ip, lport: eport, remote: host.ip, rport: port };
        procs.push({ host: origin, pid: client.pid, role: "client" });
      }
      const priv = addProc(host, {
        ...base,
        ppid: unitMainPid(host, "ssh") ?? 1,
        user: "root",
        command: `sshd: ${frame.user} [priv]`,
        stat: "Ss",
        vsz: 17712,
        rss: 11048,
        sock: { local: host.ip, lport: port, remote: origin.ip, rport: eport },
      });
      const sess = addProc(host, { ...base, ppid: priv?.pid ?? 1, user: frame.user, command: `sshd: ${frame.user}@${tty}`, stat: "S", vsz: 17712, rss: 6520 });
      const shell = addProc(host, { ...base, ppid: sess?.pid ?? 1, user: frame.user, command: "-bash", tty, from: origin.ip, stat: "Ss", vsz: 8928, rss: 5248 });
      for (const p of [priv, sess]) if (p) procs.push({ host, pid: p.pid, role: "sshd" });
      if (shell) procs.push({ host, pid: shell.pid, role: "shell" });
      const login = recordLogin(host, { user: frame.user, tty, from: origin.ip, login: ms });
      return { pid: shell?.pid, tty, procs, login };
    }
    const tty = below.tty;
    const su = addProc(host, { ...base, ppid: below.pid ?? 1, user: "root", command: launcher, tty, stat: "S+", vsz: 10504, rss: 4752 });
    const shell = addProc(host, { ...base, ppid: su?.pid ?? 1, user: frame.user, command: frame.loginShell ? "-bash" : "bash", tty, stat: "S", vsz: 8928, rss: 5112 });
    if (su) procs.push({ host, pid: su.pid, role: "launcher" });
    if (shell) procs.push({ host, pid: shell.pid, role: "shell" });
    return { pid: shell?.pid, tty, procs };
  }

  /** Shell du dessus de la pile : celui où arrivent les lignes tapées. */
  private get frame(): HostFrame {
    return this.frames[this.frames.length - 1];
  }

  /**
   * Shell de la commande en cours (Ruling P7-R17) : celui où elle a été lancée (`bind`), même si un enfant
   * l'a fermé entre-temps ; à défaut, le shell du dessus. Identité, machine, dossier et variables sont
   * lus ici : une commande et ses enfants gardent ceux de leur lancement.
   */
  private get active(): HostFrame {
    const bound = this.bound[this.bound.length - 1];
    if (bound) return bound;
    // Pendant une ligne, tout tourne lié à un shell choisi (P7-R18) : jamais « celui du dessus » par défaut.
    if (this.executing > 0) throw new UnboundShellError();
    // Hors de toute ligne (invite, interface, complétion) : le shell du dessus.
    return this.frame;
  }

  /** Exécute `fn` lié au shell `frame` (identité, machine, dossier, variables). */
  bindTo<T>(frame: HostFrame, fn: () => T): T {
    this.bound.push(frame);
    try {
      return fn();
    } finally {
      this.bound.pop();
    }
  }

  /**
   * Exécute une commande tapée (ou un maillon de la ligne) liée au shell du dessus : celui de la ligne,
   * ou un shell que cette même ligne vient d'ouvrir (`sudo -s`). Un shell fermé par un signal arrête tout.
   */
  bind<T>(fn: () => T): T {
    if (this.frame.closed) throw new ShellClosed();
    return this.bindTo(this.frame, fn);
  }

  /** Le shell où tourne la commande en cours a été fermé (la commande doit s'arrêter : `ShellClosed`). */
  get activeClosed(): boolean {
    return this.active.closed === true;
  }

  /** Identité et dossier personnel du joueur sur sa machine (shell de connexion, jamais fermé). */
  get login(): { cred: Cred; home: string } {
    const f = this.frames[0];
    return { cred: f.cred, home: f.home };
  }

  /** Shell du dessus (repère d'une ligne : fermé, la ligne s'arrête). */
  get currentFrame(): HostFrame {
    return this.frame;
  }

  /** Message de la fermeture d'un shell par un signal, affiché une fois à la fin de la ligne. */
  private closedNotice: { stdout: string; stderr: string; exitCode: number } | null = null;

  setClosedNotice(n: { stdout: string; stderr: string; exitCode: number }): void {
    this.closedNotice = n;
  }

  takeClosedNotice(): { stdout: string; stderr: string; exitCode: number } | null {
    const n = this.closedNotice;
    this.closedNotice = null;
    return n;
  }

  /** Hôte sur lequel s'exécutent les commandes (système de fichiers, événements). */
  get currentHost(): Host {
    return this.active.host;
  }

  get cwd(): string {
    return this.active.cwd;
  }

  set cwd(path: string) {
    this.active.cwd = path;
    this.active.cwdIno = undefined;
  }

  /** Inode du dossier courant, s'il est connu (`cd`). */
  get cwdIno(): number | undefined {
    return this.active.cwdIno;
  }

  set cwdIno(ino: number | undefined) {
    this.active.cwdIno = ino;
  }

  get home(): string {
    return this.active.home;
  }

  get user(): string {
    return this.active.user;
  }

  /** Identité des commandes : celle du shell courant, ou celle imposée par `sudo` pendant sa commande. */
  get cred(): Cred {
    return this.overrides[this.overrides.length - 1] ?? this.active.cred;
  }

  /** Exécute `fn` avec une autre identité (`sudo commande`). */
  runAs<T>(cred: Cred, fn: () => T): T {
    this.overrides.push(cred);
    try {
      return fn();
    } finally {
      this.overrides.pop();
    }
  }

  /** Masque des droits des fichiers créés par le shell courant (`umask`). */
  get umask(): number {
    return this.active.umask;
  }

  set umask(mask: number) {
    this.active.umask = mask & 0o777;
  }

  /** Dernière authentification réussie de `sudo` de l'utilisateur `uid` dans le shell courant (ms). */
  sudoTimestamp(uid: number): number | undefined {
    return this.active.sudoAt?.get(uid);
  }

  /** Enregistre (ou oublie, `undefined`) l'authentification de sudo de `uid` dans le shell courant. */
  setSudoTimestamp(uid: number, at: number | undefined): void {
    const f = this.active;
    if (at === undefined) f.sudoAt?.delete(uid);
    else (f.sudoAt ??= new Map()).set(uid, at);
  }

  /** Variables du shell de la session courante (`NOM=valeur`, `export`, `$NOM`). */
  get env(): Map<string, string> {
    return this.active.env;
  }

  /** Noms exportés de la session courante (`env`, `export`). */
  get exported(): Set<string> {
    return this.active.exported;
  }

  /** Copie de l'état du shell, avant un sous-shell. */
  snapshot(): ShellState {
    const f = this.frame;
    return { frame: f, cwd: f.cwd, cwdIno: f.cwdIno, umask: f.umask, env: new Map(f.env), exported: new Set(f.exported), lastStatus: this.lastStatus };
  }

  /** Rétablit l'état d'avant un sous-shell (`snapshot`). */
  restore(state: ShellState): void {
    const f = state.frame ?? this.frame;
    f.cwd = state.cwd;
    f.cwdIno = state.cwdIno;
    f.umask = state.umask;
    // Mêmes objets (le développement en cours garde une référence à `env`), contenu d'avant.
    f.env.clear();
    for (const [k, v] of state.env) f.env.set(k, v);
    f.exported.clear();
    for (const k of state.exported) f.exported.add(k);
    this.lastStatus = state.lastStatus;
  }

  /** Vrai sur une autre machine que celle du joueur (session ouverte par `ssh`). */
  get remote(): boolean {
    return this.active.host !== this.world.attacker;
  }

  /**
   * Nouveau shell : connexion `ssh` (environnement neuf, identité de l'utilisateur sur cette machine), ou
   * `su` (`via: "su"`, environnement repris de `env` quand ce n'est pas un shell de connexion).
   */
  pushHost(
    frame: Pick<HostFrame, "host" | "user" | "home" | "cwd" | "label"> & {
      cred?: Cred;
      via?: HostFrame["via"];
      loginShell?: boolean;
      env?: { env: Map<string, string>; exported: Set<string> };
      /** Ligne de commande du programme qui ouvre le shell (`ssh admin@web01`, `su - admin`), pour `ps`. */
      launcher?: string;
      /** Port de la connexion ssh (`ss`, `netstat`). */
      port?: number;
    },
  ): void {
    const { env, launcher, port, ...rest } = frame;
    prepareWorld(this.world);
    prepareSystems(this.world);
    const cred = frame.cred ?? ensureAccount(frame.host, frame.user) ?? (frame.user === "root" ? ROOT : { uid: 65534, gid: 65534, groups: [65534], user: frame.user });
    const via = frame.via ?? "login";
    const procs = this.shellProcs({ ...frame, via }, launcher ?? (via === "login" ? `ssh ${frame.user}@${frame.label}` : "su"), port ?? 22);
    this.frames.push({ ...rest, cred, umask: 0o022, via, ...(env ?? initialEnv(frame)), ...procs });
  }

  /** Copie de l'environnement du shell courant (`su` sans `-`). */
  copyEnv(): { env: Map<string, string>; exported: Set<string> } {
    return { env: new Map(this.active.env), exported: new Set(this.active.exported) };
  }

  /** Shells ouverts (la machine d'attaque comprise). */
  get shellDepth(): number {
    return this.frames.length;
  }

  /** Ferme le shell courant (`exit`) ; `null` sur la machine d'attaque, qui reste ouverte. */
  popHost(): HostFrame | null {
    if (this.frames.length <= 1) return null;
    const frame = this.frames.pop()!;
    // Ses processus se terminent ; la connexion est close pour `last`.
    for (const p of frame.procs ?? []) removeProcs(p.host, [p.pid]);
    if (frame.login) frame.login.logout = this.world.clock().getTime();
    return frame;
  }

  /** Numéro du processus du shell courant (`$$`). */
  get shellPid(): number | undefined {
    return this.active.pid;
  }

  /** Terminal du shell courant (`pts/0`). */
  get tty(): string | undefined {
    return this.active.tty;
  }

  /**
   * Shell ouvert dont `pid` (sur `host`) est un processus : le plus ancien (index dans la pile) et le rôle
   * du processus, ou `null`.
   */
  frameOfProc(host: Host, pid: number): { index: number; role: FrameProc["role"]; frame: HostFrame } | null {
    for (let i = 0; i < this.frames.length; i++) {
      const p = this.frames[i].procs?.find((x) => x.host === host && x.pid === pid);
      if (p) return { index: i, role: p.role, frame: this.frames[i] };
    }
    return null;
  }

  /** Ferme les shells à partir de `index` (lui compris) : un processus de la session a été tué. */
  closeFrames(index: number): HostFrame[] {
    const closed: HostFrame[] = [];
    while (this.frames.length > Math.max(index, 1)) {
      const f = this.popHost()!;
      // Fermé par un signal : une commande qui y tournait encore s'arrête (P7-R17) ; un `exit` n'est pas concerné.
      f.closed = true;
      closed.push(f);
    }
    return closed;
  }

  /** Ouvre un mode : ses saisies seront traitées liées au shell de la commande qui l'ouvre. */
  pushMode(mode: ShellMode): void {
    this.modeFrames.set(mode, this.active);
    this.modes.push(mode);
  }

  /** Shell où `mode` a été ouvert. */
  private modeFrame(mode: ShellMode): HostFrame {
    const frame = this.modeFrames.get(mode);
    // Un mode empilé sans `pushMode` n'a pas de shell : jamais celui du dessus par défaut (P7-R18).
    if (!frame) throw new UnboundShellError();
    return frame;
  }

  /** Traitement d'une ligne ou d'un Ctrl+C : lectures d'identité liées, erreur de liaison refusée. */
  private guarded<T>(fn: () => T, refused: () => T): T {
    this.executing++;
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof UnboundShellError) || this.strictBinding) throw e;
      console.error(e);
      // Programme interactif en cause : retiré, comme pour une erreur interne (le joueur n'est pas bloqué).
      this.popMode();
      return refused();
    } finally {
      this.executing--;
    }
  }

  popMode(): ShellMode | undefined {
    return this.modes.pop();
  }

  private get mode(): ShellMode | undefined {
    return this.modes[this.modes.length - 1];
  }

  /** Un programme interactif attend une saisie. */
  inMode(): boolean {
    return this.modes.length > 0;
  }

  /** La saisie attendue est masquée (mot de passe). */
  inputMasked(): boolean {
    return this.mode?.masked === true;
  }

  prompt(): string {
    const mode = this.mode;
    if (mode) return mode.prompt();
    const { host, user, home, cwd, cred } = this.frame;
    // Comme \w de bash : le dossier personnel en tête du chemin s'abrège en « ~ » (Ruling P7-R26).
    const shown = cwd === home ? "~" : home !== "/" && cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
    return `${user}@${host.hostname.split(".")[0]}:${shown}${cred.uid === 0 ? "#" : "$"} `;
  }

  /** Sortie finale d'une ligne : `masked` signale que la saisie suivante est masquée. */
  private finish(out: ExecOutput): ExecOutput {
    const result: ExecOutput = { ...out };
    delete result.masked;
    if (this.inputMasked()) result.masked = true;
    return result;
  }

  /**
   * Ctrl+C. Sans mode actif : rien (le shell affiche une nouvelle invite, une session distante reste
   * ouverte). Sinon : `onInterrupt` du mode, ou par défaut le mode est retiré (programme interrompu, code 130).
   */
  interrupt(): ExecOutput {
    const mode = this.mode;
    if (!mode) return { ...EMPTY };
    if (mode.onInterrupt) {
      const handler = mode.onInterrupt.bind(mode);
      return this.guarded(
        () => this.finish(this.bindTo(this.modeFrame(mode), handler)),
        () => this.finish({ ...EMPTY, stderr: UNBOUND_MESSAGE, exitCode: 1 }),
      );
    }
    this.popMode();
    return this.finish({ ...EMPTY, exitCode: 130 });
  }

  /** Ligne tapée à l'invite (ou lue par le programme interactif en cours). */
  execute(line: string): ExecOutput {
    return this.executeLine(line).output;
  }

  /**
   * Exécute une ligne et renvoie aussi la ligne à journaliser : celle d'après le développement de
   * l'historique (`!!`, `!n` : affichée avant sa sortie, comme bash, et gardée dans l'historique), ou
   * `null` quand rien n'a été exécuté (événement introuvable). `history: false` (rejeu d'une ligne
   * journalisée) : pas de développement de l'historique, la ligne est déjà celle qui a été exécutée.
   */
  executeLine(line: string, opts: { history?: boolean } = {}): { output: ExecOutput; line: string | null } {
    const result = this.guarded(
      () => this.executeGuarded(line, opts),
      () => {
        this.lastStatus = 1;
        return { output: this.finish({ stdout: "", stderr: UNBOUND_MESSAGE, exitCode: 1, clear: false }), line };
      },
    );
    this.checkWatches();
    return result;
  }

  /**
   * Relances de cron dues à ce pas d'horloge, sur chaque machine : évaluées au début de
   * chaque ligne, même si rien ne consulte la table des processus, avec la crontab de ce moment ; chaque
   * relance émet `process_respawned`. Les crontabs lues sont comptées au travail de la ligne.
   */
  private respawnDue(): void {
    const now = this.world.clock().getTime();
    const hosts = this.world.hosts.includes(this.world.attacker) ? this.world.hosts : [this.world.attacker, ...this.world.hosts];
    for (const host of hosts) {
      if (!host.system || host.system.respawns.length === 0) continue;
      procTable(
        host,
        now,
        (chars) => {
          this.work.left -= Math.floor(chars / TEXT_BYTES_PER_WORK);
        },
        (p) => this.events.emit({ type: "process_respawned", host: host.ip, pid: p.pid, command: p.command, user: p.user }),
      );
    }
  }

  /**
   * Dernier état vu de chaque fichier surveillé (« ip\nchemin\ntest » → numéro de nœud, date de modification et
   * contenu, gardé par référence ; `null` : absent).
   */
  private readonly watchSeen = new Map<string, { ino: number; mtime: number; content: string } | null>();

  /**
   * Fin d'une ligne : chaque fichier surveillé dont le numéro de nœud, la date de modification ou le contenu a
   * changé est testé (Ruling P7-R28) ; un test vérifié émet `file_matched`, comme la disparition d'un fichier
   * surveillé avec `absent`. Comparer l'état (et non les événements d'écriture, fusionnés quand ils se
   * répètent, P7-R9) voit chaque réécriture, avec l'état final de la ligne : un fichier déplacé puis remis tel
   * quel sur la même ligne n'a pas changé ; la date (un pas d'horloge par action) voit un fichier réécrit à
   * l'identique par une action suivante, que la mission peut attribuer à son nouvel auteur. Nœud et date sont
   * comparés d'abord ; le contenu (gardé par référence) seulement s'ils sont égaux. Chaque test lit le contenu
   * entier : il est compté au travail de la ligne, et le rejeu serveur peut s'arrêter avant.
   */
  private checkWatches(emit = true): void {
    for (const host of this.world.hosts) {
      for (const watch of host.watches ?? []) {
        const key = `${host.ip}\n${watch.path}\n${watch.check}`;
        const info = host.vfs.lstat(watch.path);
        const state = info?.kind === "file" ? { ino: info.ino, mtime: info.mtime.getTime(), content: host.vfs.read(watch.path) } : null;
        const seen = this.watchSeen.get(key);
        if (seen !== undefined && (seen === null ? state === null : state !== null && seen.ino === state.ino && seen.mtime === state.mtime && seen.content === state.content)) {
          continue;
        }
        this.watchSeen.set(key, state);
        if (!emit) continue;
        if (state === null) {
          if (watch.absent && seen !== null) this.events.emit({ type: "file_matched", host: host.ip, path: watch.path, check: watch.check });
          continue;
        }
        if (this.shouldStop?.()) throw new ReplayBudgetError();
        this.work.left -= Math.floor(state.content.length / TEXT_BYTES_PER_WORK);
        if (watch.test(state.content)) this.events.emit({ type: "file_matched", host: host.ip, path: watch.path, check: watch.check });
      }
    }
  }

  /** État d'écriture des fichiers surveillés par un test de script (`FileWatch.script`), au début d'un script. */
  watchScriptStart(): Map<string, ReturnType<Vfs["writeState"]>> {
    const start = new Map<string, ReturnType<Vfs["writeState"]>>();
    for (const host of this.world.hosts) {
      for (const watch of host.watches ?? []) if (watch.script !== undefined) start.set(`${host.ip}\n${watch.path}`, host.vfs.writeState(watch.path));
    }
    return start;
  }

  /**
   * Fin d'un script lancé depuis l'invite (P7-R33) : pour chaque fichier surveillé par un test de script, ce que
   * le script a écrit — tout le contenu s'il a recréé ou réécrit le fichier, sinon ce qu'il a ajouté à la fin —
   * est testé ; vrai, `file_matched` (nom du test de script) est émis. Compté au travail de la ligne.
   */
  watchScriptEnd(start: Map<string, ReturnType<Vfs["writeState"]>>): void {
    for (const host of this.world.hosts) {
      for (const watch of host.watches ?? []) {
        if (watch.script === undefined) continue;
        const before = start.get(`${host.ip}\n${watch.path}`) ?? null;
        const after = host.vfs.writeState(watch.path);
        if (after === null) continue;
        const rewritten = before === null || before.ino !== after.ino || before.rewrites !== after.rewrites;
        const written = rewritten ? after.content : after.content.slice(before.content.length);
        if (written === "") continue;
        if (this.shouldStop?.()) throw new ReplayBudgetError();
        this.work.left -= Math.floor(written.length / TEXT_BYTES_PER_WORK);
        if (watch.test(written)) this.events.emit({ type: "file_matched", host: host.ip, path: watch.path, check: watch.script });
      }
    }
  }

  private executeGuarded(line: string, opts: { history?: boolean }): { output: ExecOutput; line: string | null } {
    this.gameLineAtCap = false;
    const refused = (journaled: string) => {
      this.lastStatus = 1;
      return { output: { stdout: "", stderr: EVENT_LIMIT_MESSAGE, exitCode: 1, clear: false }, line: journaled };
    };
    // Journal plein (P7-R10) : une ligne lue par un programme interactif est refusée.
    if (this.events.full() && this.mode && line.trim() !== "") return refused(line);
    const mode = this.mode;
    if (mode) {
      // Ligne lue par un programme (mot de passe de sudo…) : elle peut lancer une commande, budget neuf.
      this.work = { left: MAX_LINE_WORK };
      this.respawnDue();
      let out: ExecOutput;
      try {
        // La saisie est traitée dans le shell où le programme a été lancé (P7-R18), même s'il a été fermé.
        out = this.bindTo(this.modeFrame(mode), () => mode.handle(line, this));
      } catch (e) {
        if (e instanceof UnboundShellError) throw e;
        if (e instanceof ReplayBudgetError) throw e;
        if (e instanceof ShellClosed) {
          // Commande lancée après un mot de passe (sudo) qui a fermé son shell : message de fermeture.
          if (this.mode === mode) this.popMode();
          const n = this.takeClosedNotice() ?? { stdout: "", stderr: "", exitCode: 1 };
          this.lastStatus = n.exitCode;
          return { output: this.finish({ stdout: n.stdout, stderr: n.stderr, exitCode: n.exitCode, clear: false }), line };
        }
        // Borne dépassée par la commande lancée après un mot de passe (sudo) : son message.
        if (!(e instanceof LimitExceeded)) console.error(e);
        // Programme interactif en erreur : retiré, retour à l'invite (la session reste utilisable).
        if (this.mode === mode) this.popMode();
        out = { stdout: "", stderr: e instanceof LimitExceeded ? e.message : "erreur interne du simulateur (CyberLab)", exitCode: 1, clear: false };
      }
      if (this.shouldStop?.()) throw new ReplayBudgetError();
      return { output: this.finish(this.withNotice({ ...out, stdout: cap(out.stdout) })), line };
    }
    if (line.trim() === "") return { output: { ...EMPTY }, line };

    let run = line;
    let echo = "";
    if (opts.history !== false) {
      const h = expandHistory(line, this.history);
      if (!h.ok) return { output: { stdout: "", stderr: h.error, exitCode: 1, clear: false }, line: null };
      if (h.changed) {
        run = h.line;
        echo = run;
      }
    }
    // Journal plein (P7-R10) : plus aucune ligne n'est exécutée, au rejeu comme en jeu, sauf une commande
    // de jeu seule (`submit`, `hint`) dont les événements sont toujours gardés. Décidé sur la ligne
    // développée (`!!`, `!n`) : celle qui s'exécute et qui est journalisée, donc la même au rejeu.
    if (this.events.full()) {
      if (!loneGameCommand(run)) return refused(run);
      this.gameLineAtCap = true;
    }
    this.history.push(run);

    const parsed = parseScript(run);
    let out: ExecOutput;
    if (!parsed.ok) {
      this.lastStatus = 2;
      out = { stdout: "", stderr: parsed.error, exitCode: 2, clear: false };
    } else {
      // La ligne s'exécute dans le shell du dessus, où elle a été tapée.
      try {
        out = this.bindTo(this.frame, () => this.runScript(parsed.script, { stdin: "", interactive: true }));
      } catch (e) {
        if (e instanceof ReplayBudgetError || e instanceof UnboundShellError) throw e;
        // Erreur inattendue (pile JavaScript…) après que la ligne a pu changer le monde : elle reste
        // journalisée (rien n'est annulé), avec un message ; le rejeu repasse par le même chemin.
        console.error(e);
        this.lastStatus = 1;
        out = { stdout: "", stderr: INTERNAL_LINE_MESSAGE, exitCode: 1, clear: false };
      }
    }
    if (echo !== "" && !out.clear) {
      // Ligne développée affichée avant sa sortie, sur la sortie d'erreur (comme bash).
      const [first, ...others] = outputChunks(out);
      const chunks: OutputChunk[] =
        first?.stream === "stderr" ? [{ stream: "stderr", text: `${echo}\n${first.text}` }, ...others] : [{ stream: "stderr", text: echo }, ...(first ? [first] : []), ...others];
      out = { ...out, stderr: out.stderr === "" ? echo : `${echo}\n${out.stderr}`, chunks };
    }
    return { output: this.finish(this.withNotice(out)), line: run };
  }

  /** Message d'un shell fermé par un signal pendant la ligne, s'il n'a pas encore été affiché. */
  private withNotice(out: ExecOutput): ExecOutput {
    const n = this.takeClosedNotice();
    if (!n) return out;
    const chunks: OutputChunk[] = [...outputChunks(out)];
    if (n.stdout !== "") chunks.push({ stream: "stdout", text: n.stdout });
    if (n.stderr !== "") chunks.push({ stream: "stderr", text: n.stderr });
    return {
      ...out,
      stdout: out.stdout + n.stdout,
      stderr: [out.stderr, n.stderr].filter((x) => x !== "").join("\n"),
      exitCode: n.exitCode,
      chunks,
    };
  }

  /**
   * Exécute un AST (ligne tapée, plus tard script) sur l'hôte courant. Avec `interactive`, une commande
   * seule sur sa ligne (sans tube, redirection ni affectation) peut ouvrir un mode interactif.
   */
  runScript(script: Script, io: ScriptIo): ExecOutput {
    // Une nouvelle ligne (et non un script lancé par elle) reçoit un budget de travail neuf, et cron relance
    // d'abord ce qui doit l'être à ce pas d'horloge.
    if (this.running === 0) {
      this.work = { left: MAX_LINE_WORK };
      this.respawnDue();
    }
    this.running++;
    try {
      return executeScript(
        { session: this, world: this.world, events: this.events, registry: this.registry, game: this.game, shouldStop: this.shouldStop },
        script,
        io,
      );
    } finally {
      this.running--;
    }
  }
}
