import type { MissionDefinition } from "../engine/game/missionTypes";
import { initiation } from "./00-initiation/mission";
import { boulangerie } from "./01-boulangerie/mission";
import { serveurOublie } from "./02-serveur-oublie/mission";
import { linuxReperes } from "./10-linux-reperes/mission";
import { linuxJournaux } from "./11-linux-journaux/mission";
import { linuxDroits } from "./12-linux-droits/mission";
import { linuxProcessus } from "./13-linux-processus/mission";
import { linuxDonnees } from "./14-linux-donnees/mission";
import { linuxScript } from "./15-linux-script/mission";

export const missions: MissionDefinition[] = [initiation, boulangerie, serveurOublie, linuxReperes, linuxJournaux, linuxDroits, linuxProcessus, linuxDonnees, linuxScript].sort((a, b) => a.order - b.order);

export function getMission(id: string): MissionDefinition | undefined {
  return missions.find((m) => m.id === id);
}

/**
 * Mission à proposer après la réussite de `currentId` (toutes les missions sont ouvertes, aucun prérequis) :
 * la suivante dans l'ordre qui n'est pas encore réussie — la mission courante comptant comme réussie ;
 * après la dernière, on repart du début. `undefined` si toutes sont réussies.
 */
export function nextMission(
  currentId: string,
  completedIds: readonly string[],
  list: readonly MissionDefinition[] = missions,
): MissionDefinition | undefined {
  const done = new Set([...completedIds, currentId]);
  const at = list.findIndex((m) => m.id === currentId);
  const after = at < 0 ? list : [...list.slice(at + 1), ...list.slice(0, at)];
  return after.find((m) => !done.has(m.id));
}
