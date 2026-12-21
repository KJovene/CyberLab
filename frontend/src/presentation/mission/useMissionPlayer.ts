import { useEffect, useState, useSyncExternalStore } from "react";
import type { MissionPlayer, MissionSnapshot } from "@/application/MissionPlayer";
import type { RunKey, SavedRun } from "@/domain/run";
import { useServices } from "../services";

/** Ouvre la mission tant que le composant est affiché ; `key` ne change pas pendant ce temps. */
export function useMissionPlayer(key: RunKey, run: SavedRun | null): { player: MissionPlayer; snapshot: MissionSnapshot } {
  const services = useServices();
  const [player] = useState(() => services.createMissionPlayer(key));
  const snapshot = useSyncExternalStore(player.subscribe, player.getSnapshot);

  useEffect(() => {
    void player.open(run);
    return () => player.close();
  }, [player, run]);

  return { player, snapshot };
}
