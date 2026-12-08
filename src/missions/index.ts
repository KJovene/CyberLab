import type { MissionDefinition } from "../engine/game/missionTypes";
import { initiation } from "./00-initiation/mission";

export const missions: MissionDefinition[] = [initiation].sort((a, b) => a.order - b.order);

export function getMission(id: string): MissionDefinition | undefined {
  return missions.find((m) => m.id === id);
}
