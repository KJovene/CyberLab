import type { CommandRegistry } from "../commands/registry";
import type { CommandResult, GameHooks } from "../commands/types";
import type { EventLog } from "../events/eventLog";
import type { World } from "../world/types";
import { VfsError } from "../world/vfs";
import { MAX_OUTPUT } from "../commands/limits";
import { ReplayBudgetError } from "./budget";
import { parseLine } from "./parser";

export interface ExecOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
  clear: boolean;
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
  cwd = "/home/recrue";
  readonly home = "/home/recrue";
  readonly user = "recrue";
  history: string[] = [];

  constructor(opts: { world: World; events: EventLog; registry: CommandRegistry; game?: GameHooks; shouldStop?: () => boolean }) {
    this.shouldStop = opts.shouldStop;
    this.world = opts.world;
    this.events = opts.events;
    this.registry = opts.registry;
    this.game = opts.game;
  }

  prompt(): string {
    const shown = this.cwd === this.home ? "~" : this.cwd;
    return `${this.user}@${this.world.attacker.hostname}:${shown}$ `;
  }

  execute(line: string): ExecOutput {
    if (line.trim() === "") return { ...EMPTY };
    this.history.push(line);

    const parsed = parseLine(line);
    if (!parsed.ok) return { stdout: "", stderr: parsed.error, exitCode: 2, clear: false };

    const host = this.world.attacker;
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

    return { stdout, stderr: stderrs.join("\n"), exitCode, clear };
  }
}
