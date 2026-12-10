import type { CommandRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import type { EventLog } from "../events/eventLog";
import type { Host, World } from "../world/types";
import { ReplayBudgetError } from "./budget";
import type { HostFrame, ShellMode } from "./modes";
import type { Script } from "./ast";
import { cap, executeScript, type ScriptIo } from "./executor";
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

  constructor(opts: { world: World; events: EventLog; registry: CommandRegistry; game?: GameHooks; shouldStop?: () => boolean }) {
    this.shouldStop = opts.shouldStop;
    this.world = opts.world;
    this.events = opts.events;
    this.registry = opts.registry;
    this.game = opts.game;
    const attacker = opts.world.attacker;
    this.frames = [{ host: attacker, user: "recrue", home: "/home/recrue", cwd: "/home/recrue", label: attacker.ip }];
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

  /** Vrai dans une session ouverte par `ssh` (hors de la machine d'attaque). */
  get remote(): boolean {
    return this.frames.length > 1;
  }

  pushHost(frame: HostFrame): void {
    this.frames.push(frame);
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

  execute(line: string): ExecOutput {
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
      return this.finish({ ...out, stdout: cap(out.stdout) });
    }
    if (line.trim() === "") return { ...EMPTY };
    this.history.push(line);

    const parsed = parseScript(line);
    if (!parsed.ok) return { stdout: "", stderr: parsed.error, exitCode: 2, clear: false };
    return this.finish(this.runScript(parsed.script, { stdin: "", interactive: true }));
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
