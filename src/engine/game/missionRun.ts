import { createDefaultRegistry } from "../commands/registry";
import type { GameHooks } from "../commands/types";
import { EventLog } from "../events/eventLog";
import { ShellSession, type ExecOutput } from "../shell/session";
import type { MissionDefinition, MissionPhase } from "./missionTypes";

export class MissionRun implements GameHooks {
  readonly session: ShellSession;
  readonly events: EventLog;

  constructor(
    private readonly def: MissionDefinition,
    opts: { clock?: () => Date } = {},
  ) {
    const clock = opts.clock ?? (() => new Date());
    this.events = new EventLog();
    this.session = new ShellSession({
      world: def.createWorld(clock),
      events: this.events,
      registry: createDefaultRegistry(),
      game: this,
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
    return this.session.execute(line);
  }

  submitFlag(flag: string): boolean {
    const correct = flag.trim() === this.def.flag;
    this.events.emit({ type: "flag_submitted", correct });
    return correct;
  }

  requestHint(): { objectiveLabel: string; level: number; text: string } | null {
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
