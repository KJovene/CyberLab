import { createDefaultRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import { EventLog } from "../events/eventLog";
import { ShellSession, type ExecOutput } from "../shell/session";
import type { MissionDefinition, MissionPhase } from "./missionTypes";
import { asRunAction, MAX_TRANSCRIPT_ENTRIES, type SavedAction, type TranscriptEntry } from "./runActions";

export { ReplayBudgetError } from "../shell/budget";
import { ReplayBudgetError } from "../shell/budget";

export class MissionRun implements GameHooks {
  readonly session: ShellSession;
  readonly events: EventLog;

  private readonly log: SavedAction[] = [];
  /** Transcript depuis le dernier `clear`, limité aux `MAX_TRANSCRIPT_ENTRIES` dernières entrées. */
  private entries: TranscriptEntry[] = [];
  private depth = 0;
  private readonly keepTranscript: boolean;

  constructor(
    private readonly def: MissionDefinition,
    opts: { clock?: () => Date; keepTranscript?: boolean; shouldStop?: () => boolean } = {},
  ) {
    this.keepTranscript = opts.keepTranscript ?? true;
    const clock = opts.clock ?? (() => new Date());
    this.events = new EventLog();
    this.session = new ShellSession({
      world: def.createWorld(clock),
      events: this.events,
      registry: createDefaultRegistry(),
      game: this,
      shouldStop: opts.shouldStop,
    });
  }

  phase(): MissionPhase {
    return this.events.some((e) => e.type === "flag_submitted" && e.correct) ? "captured" : "attack";
  }

  objectives(): { id: string; label: string; done: boolean; current: boolean; guide?: string }[] {
    const all = this.events.all();
    let currentFound = false;
    return this.def.objectives.map((o) => {
      const done = o.isDone(all);
      const current = !done && !currentFound;
      if (current) currentFound = true;
      return { id: o.id, label: o.label, done, current, guide: o.guide };
    });
  }

  pathsAchieved(): string[] {
    const all = this.events.all();
    return this.def.paths.filter((p) => p.achieved(all)).map((p) => p.id);
  }

  hintsUsed(): number {
    return this.events.all().filter((e) => e.type === "hint_used").length;
  }

  execute(line: string): ExecOutput {
    const prompt = this.session.prompt();
    const outer = this.depth === 0;
    this.depth++;
    let output: ExecOutput;
    try {
      output = this.session.execute(line);
    } finally {
      this.depth--;
    }
    if (outer && line.trim() !== "") {
      this.log.push({ type: "cmd", line });
      if (this.keepTranscript) this.record({ prompt, line, output });
    }
    return output;
  }

  private record(entry: TranscriptEntry): void {
    if (entry.output.clear) {
      this.entries = [];
      return;
    }
    this.entries.push(entry);
    if (this.entries.length > MAX_TRANSCRIPT_ENTRIES) this.entries.shift();
  }

  /** Journal à sauvegarder ; les éléments inconnus d'une sauvegarde restaurée y restent, à leur place. */
  actions(): readonly SavedAction[] {
    return this.log;
  }

  transcript(): readonly TranscriptEntry[] {
    return this.entries;
  }

  progress(): { done: number; total: number; captured: boolean } {
    const o = this.objectives();
    return { done: o.filter((x) => x.done).length, total: o.length, captured: this.phase() === "captured" };
  }

  /**
   * Rejoue un journal d'actions sur une partie neuve. Les éléments inconnus ou mal formés sont
   * conservés tels quels dans `actions()` (une nouvelle sauvegarde ne les perd pas), sans effet.
   */
  static restore(
    def: MissionDefinition,
    actions: readonly SavedAction[],
    opts: { clock?: () => Date; keepTranscript?: boolean; shouldStop?: () => boolean } = {},
  ): MissionRun {
    const run = new MissionRun(def, opts);
    for (const a of actions) {
      if (opts.shouldStop?.()) throw new ReplayBudgetError();
      const known = asRunAction(a);
      if (known === null) {
        run.log.push(a);
        continue;
      }
      switch (known.type) {
        case "cmd":
          run.execute(known.line);
          break;
        case "hint":
          run.requestHint();
          break;
        default:
          assertNever(known);
      }
    }
    return run;
  }

  submitFlag(flag: string): boolean {
    const correct = flag.trim() === this.def.flag;
    this.events.emit({ type: "flag_submitted", correct });
    return correct;
  }

  requestHint(): { objectiveLabel: string; level: number; text: string } | null {
    const result = this.giveHint();
    if (result && this.depth === 0) this.log.push({ type: "hint" });
    return result;
  }

  private giveHint(): { objectiveLabel: string; level: number; text: string } | null {
    const current = this.objectives().find((o) => o.current);
    if (!current) return null;
    const def = this.def.objectives.find((o) => o.id === current.id);
    if (!def) return null;
    const used = this.events.all().filter((e) => e.type === "hint_used" && e.objectiveId === current.id).length;
    const level = Math.min(used + 1, 3);
    this.events.emit({ type: "hint_used", objectiveId: current.id, level });
    return { objectiveLabel: def.label, level, text: def.hints[level - 1] };
  }

  subscribe(fn: () => void): () => void {
    return this.events.subscribe(() => fn());
  }
}

function assertNever(x: never): never {
  throw new Error(`Action non gérée : ${JSON.stringify(x)}`);
}
