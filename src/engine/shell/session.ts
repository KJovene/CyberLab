import type { CommandRegistry } from "../commands/registry";
import type { CommandResult, GameHooks } from "../commands/types";
import type { EventLog } from "../events/eventLog";
import type { Host, World } from "../world/types";
import { VfsError } from "../world/vfs";
import { MAX_OUTPUT } from "../commands/limits";
import { ReplayBudgetError } from "./budget";
import type { HostFrame, ShellMode } from "./modes";
import { parseLine } from "./parser";

export interface ExecOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
  clear: boolean;
  /** Présent (vrai) quand la saisie suivante est masquée (mot de passe) : champ `type="password"`. */
  masked?: boolean;
}

const TRUNCATED = "\n(CyberLab) sortie tronquée à 1 Mio\n";

function cap(text: string): string {
  return text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) + TRUNCATED : text;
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

    const parsed = parseLine(line);
    if (!parsed.ok) return { stdout: "", stderr: parsed.error, exitCode: 2, clear: false };

    const host = this.currentHost;
    // Commande seule, sans tube ni redirection : peut ouvrir un programme interactif (ssh).
    const interactive = parsed.pipeline.length === 1 && !parsed.redirect;
    const stderrs: string[] = [];
    let stdin = "";
    let result: CommandResult = { stdout: "", exitCode: 0 };
    let clear = false;

    for (const argv of parsed.pipeline) {
      const name = argv[0];
      this.events.emit({ type: "command_run", name });
      const cmd = this.registry.get(name);
      if (!cmd) {
        result = {
          stdout: "",
          stderr: `bash: ${name}: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles.`,
          exitCode: 127,
        };
      } else {
        try {
          result = cmd.run({
            argv,
            stdin,
            session: this,
            world: this.world,
            host,
            events: this.events,
            game: this.game,
            shouldStop: this.shouldStop,
            interactive,
          });
        } catch (e) {
          if (e instanceof ReplayBudgetError) throw e;
          console.error(e);
          result = { stdout: "", stderr: `${name}: erreur interne du simulateur (CyberLab)`, exitCode: 1 };
        }
      }
      if (result.stderr) stderrs.push(result.stderr);
      if (result.clear) clear = true;
      result = { ...result, stdout: cap(result.stdout) };
      stdin = result.stdout;
      if (this.shouldStop?.()) throw new ReplayBudgetError();
    }

    let stdout = result.stdout;
    let exitCode = result.exitCode;

    if (parsed.redirect) {
      const { path, append } = parsed.redirect;
      const abs = host.vfs.resolve(this.cwd, path, this.home);
      try {
        host.vfs.write(abs, stdout, append);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        if (e.code === "ENOSPC") {
          const last = parsed.pipeline[parsed.pipeline.length - 1][0];
          stderrs.push(`${last === "echo" ? "bash: echo" : last}: write error: No space left on device`);
        } else {
          stderrs.push(`bash: ${path}: ${e.code === "EISDIR" ? "Is a directory" : "No such file or directory"}`);
        }
        exitCode = 1;
      }
      stdout = "";
    }

    return this.finish({ stdout, stderr: stderrs.join("\n"), exitCode, clear });
  }
}
