import { createContext, use } from "react";
import type { LoadMission } from "@/application/LoadMission";
import type { MissionPlayer } from "@/application/MissionPlayer";
import type { PreferenceStore } from "@/application/ports/PreferenceStore";
import type { SessionGateway } from "@/application/ports/SessionGateway";
import type { SignIn } from "@/application/SignIn";

/** Ce que l'interface reçoit de l'assemblage (`main.tsx`). */
export interface AppServices {
  readonly sessions: Pick<SessionGateway, "current">;
  readonly signIn: SignIn;
  readonly loadMission: LoadMission;
  readonly preferences: PreferenceStore;
  /** Un lecteur par écran de mission ouvert. */
  createMissionPlayer(missionId: string): MissionPlayer;
}

export const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const services = use(ServicesContext);
  if (!services) throw new Error("ServicesContext manquant.");
  return services;
}
