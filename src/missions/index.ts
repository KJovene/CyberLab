import type { MissionDefinition } from "../engine/game/missionTypes";
import { initiation } from "./00-initiation/mission";
import { boulangerie } from "./01-boulangerie/mission";
import { serveurOublie } from "./02-serveur-oublie/mission";

export const missions: MissionDefinition[] = [initiation, boulangerie, serveurOublie].sort((a, b) => a.order - b.order);

export function getMission(id: string): MissionDefinition | undefined {
  return missions.find((m) => m.id === id);
}
