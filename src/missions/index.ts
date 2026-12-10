import type { MissionDefinition } from "../engine/game/missionTypes";
import { isUnlocked } from "../engine/game/scoring";
import { initiation } from "./00-initiation/mission";
import { boulangerie } from "./01-boulangerie/mission";
import { serveurOublie } from "./02-serveur-oublie/mission";

export const missions: MissionDefinition[] = [initiation, boulangerie, serveurOublie].sort((a, b) => a.order - b.order);

export function getMission(id: string): MissionDefinition | undefined {
  return missions.find((m) => m.id === id);
}

/**
 * Mission à proposer après la réussite de `currentId` : la première (dans l'ordre) qui est débloquée
 * — la mission courante comptant comme réussie — et pas encore réussie ; `undefined` s'il n'y en a pas.
 */
export function nextMission(
  currentId: string,
  completedIds: readonly string[],
  list: readonly MissionDefinition[] = missions,
): MissionDefinition | undefined {
  const done = new Set([...completedIds, currentId]);
  return list.find((m) => !done.has(m.id) && isUnlocked(m, done));
}
