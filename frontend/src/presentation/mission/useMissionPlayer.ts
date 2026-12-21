import { useEffect, useState, useSyncExternalStore } from "react";
import type { MissionPlayer, MissionSnapshot } from "@/application/MissionPlayer";
import type { SavedRun } from "@/domain/run";
import { useServices } from "../services";

/** Ouvre la mission tant que le composant est affiché, et suit les événements de la page qui concernent la sauvegarde. */
export function useMissionPlayer(missionId: string, run: SavedRun | null): { player: MissionPlayer; snapshot: MissionSnapshot } {
  const services = useServices();
  const [player] = useState(() => services.createMissionPlayer());
  const snapshot = useSyncExternalStore(player.subscribe, player.getSnapshot);

  useEffect(() => {
    void player.open(missionId, run);
    return () => player.close();
  }, [player, missionId, run]);

  useEffect(() => {
    const onHide = () => player.saveBeforeLeaving();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    const onOnline = () => player.retrySave();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [player]);

  return { player, snapshot };
}
