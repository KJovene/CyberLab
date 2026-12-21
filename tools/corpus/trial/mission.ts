/** Mission « essai » : les objectifs de `backend/corpus/monde-essai.json`, dans son monde. */
import type { GameEvent } from "@/engine/events/eventLog";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { getMission } from "@/missions";
import { createTrialWorld, TRIAL, type EventSpec } from "./world";

export function hasEvent(expected: EventSpec): (events: readonly GameEvent[]) => boolean {
  const fields = Object.entries(expected);
  return (events) => events.some((event) => fields.every(([name, value]) => (event as Record<string, unknown>)[name] === value));
}

const { id, flag, xp, objectives, paths } = TRIAL.mission;

export const TRIAL_MISSION: MissionDefinition = {
  // Présentation (titre, débrief…) : elle ne change rien à une partie.
  ...getMission("initiation")!,
  correction: undefined,
  submitGate: undefined,
  id,
  flag,
  xp,
  objectives: objectives.map(({ done, ...objective }) => ({ ...objective, isDone: hasEvent(done) })),
  paths: paths.map(({ achieved, ...path }) => ({ ...path, achieved: hasEvent(achieved) })),
  createWorld: createTrialWorld,
};
