import type { CommandRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import type { EventLog } from "../events/eventLog";
import type { Host, World } from "../world/types";
import { ReplayBudgetError } from "./budget";
import type { HostFrame, ShellMode } from "./modes";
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

export const DEFAULT_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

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

/** État d'un shell recopié par un sous-shell (`$(…)`, maillon d'un tube) : rien n'en ressort. */
export interface ShellState {
  cwd: string;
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
  /** Pile des sessions ouvertes : l'attaquant en bas, chaque `ssh` réussi au-dessus. */
  private readonly frames: HostFrame[];
  /** Pile des modes interactifs (le dernier reçoit les lignes). */
  private readonly modes: ShellMode[] = [];
  /** Historique de la partie (partagé entre les hôtes) ; les lignes lues par un mode n'y entrent pas. */
  history: string[] = [];
  /** `$?` : code de sortie de la dernière commande. */
  lastStatus = 0;

  constructor(opts: { world: World; events: EventLog; registry: CommandRegistry; game?: GameHooks; shouldStop?: () => boolean }) {
    this.shouldStop = opts.shouldStop;
    this.world = opts.world;
    this.events = opts.events;
    this.registry = opts.registry;
    this.game = opts.game;
    const attacker = opts.world.attacker;
    const start = { host: attacker, user: "recrue", home: "/home/recrue", cwd: "/home/recrue", label: attacker.ip };
    this.frames = [{ ...start, ...initialEnv(start) }];
  }

  private get frame(): HostFrame {
    return this.frames[this.frames.length - 1];
  }

  /** Hôte sur lequel s'exécutent les commandes (système de fichiers, événements). */
  get currentHost(): Host {
    return this.frame.host;
  }

  get cwd(): string {
    return this.frame.cwd;
  }

  set cwd(path: string) {
    this.frame.cwd = path;
  }

  get home(): string {
    return this.frame.home;
  }

  get user(): string {
    return this.frame.user;
  }

  /** Variables du shell de la session courante (`NOM=valeur`, `export`, `$NOM`). */
  get env(): Map<string, string> {
    return this.frame.env;
  }

  /** Noms exportés de la session courante (`env`, `export`). */
  get exported(): Set<string> {
    return this.frame.exported;
  }

  /** Copie de l'état du shell, avant un sous-shell. */
  snapshot(): ShellState {
    const f = this.frame;
    return { cwd: f.cwd, env: new Map(f.env), exported: new Set(f.exported), lastStatus: this.lastStatus };
  }

  /** Rétablit l'état d'avant un sous-shell (`snapshot`). */
  restore(state: ShellState): void {
    const f = this.frame;
    f.cwd = state.cwd;
    // Mêmes objets (le développement en cours garde une référence à `env`), contenu d'avant.
    f.env.clear();
    for (const [k, v] of state.env) f.env.set(k, v);
    f.exported.clear();
    for (const k of state.exported) f.exported.add(k);
    this.lastStatus = state.lastStatus;
  }

  /** Vrai dans une session ouverte par `ssh` (hors de la machine d'attaque). */
  get remote(): boolean {
    return this.frames.length > 1;
  }

  /** Nouvelle session (connexion `ssh`) : son shell part d'un environnement neuf. */
  pushHost(frame: Omit<HostFrame, "env" | "exported">): void {
    this.frames.push({ ...frame, ...initialEnv(frame) });
  }

  /** Ferme la session distante courante (`exit`) ; `null` sur la machine d'attaque, qui reste ouverte. */
  popHost(): HostFrame | null {
    return this.frames.length > 1 ? this.frames.pop()! : null;
  }

  pushMode(mode: ShellMode): void {
    this.modes.push(mode);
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
    const { host, user, home, cwd } = this.frame;
    const shown = cwd === home ? "~" : cwd;
    return `${user}@${host.hostname.split(".")[0]}:${shown}${user === "root" ? "#" : "$"} `;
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
    if (mode.onInterrupt) return this.finish(mode.onInterrupt());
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
    const mode = this.mode;
    if (mode) {
      let out: ExecOutput;
      try {
        out = mode.handle(line, this);
      } catch (e) {
        if (e instanceof ReplayBudgetError) throw e;
        console.error(e);
        // Programme interactif en erreur : retiré, retour à l'invite (la session reste utilisable).
        if (this.mode === mode) this.popMode();
        out = { stdout: "", stderr: "erreur interne du simulateur (CyberLab)", exitCode: 1, clear: false };
      }
      if (this.shouldStop?.()) throw new ReplayBudgetError();
      return { output: this.finish({ ...out, stdout: cap(out.stdout) }), line };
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
    this.history.push(run);

    const parsed = parseScript(run);
    let out: ExecOutput;
    if (!parsed.ok) {
      this.lastStatus = 2;
      out = { stdout: "", stderr: parsed.error, exitCode: 2, clear: false };
    } else {
      out = this.runScript(parsed.script, { stdin: "", interactive: true });
    }
    if (echo !== "" && !out.clear) {
      // Ligne développée affichée avant sa sortie, sur la sortie d'erreur (comme bash).
      const [first, ...others] = outputChunks(out);
      const chunks: OutputChunk[] =
        first?.stream === "stderr" ? [{ stream: "stderr", text: `${echo}\n${first.text}` }, ...others] : [{ stream: "stderr", text: echo }, ...(first ? [first] : []), ...others];
      out = { ...out, stderr: out.stderr === "" ? echo : `${echo}\n${out.stderr}`, chunks };
    }
    return { output: this.finish(out), line: run };
  }

  /**
   * Exécute un AST (ligne tapée, plus tard script) sur l'hôte courant. Avec `interactive`, une commande
   * seule sur sa ligne (sans tube, redirection ni affectation) peut ouvrir un mode interactif.
   */
  runScript(script: Script, io: ScriptIo): ExecOutput {
    return executeScript(
      { session: this, world: this.world, events: this.events, registry: this.registry, game: this.game, shouldStop: this.shouldStop },
      script,
      io,
    );
  }
}
