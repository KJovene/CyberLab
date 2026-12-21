import { useEffect, useState, useSyncExternalStore } from "react";
import type { MissionPlayer, MissionSnapshot } from "@/application/MissionPlayer";
import type { SavedRun } from "@/domain/run";
import { useServices } from "../services";

/** Ouvre la mission tant que le composant est affiché ; `missionId` ne change pas pendant ce temps. */
export function useMissionPlayer(missionId: string, run: SavedRun | null): { player: MissionPlayer; snapshot: MissionSnapshot } {
  const services = useServices();
  const [player] = useState(() => services.createMissionPlayer(missionId));
  const snapshot = useSyncExternalStore(player.subscribe, player.getSnapshot);

  useEffect(() => {
    void player.open(run);
    return () => player.close();
  }, [player, run]);

  return { player, snapshot };
}
