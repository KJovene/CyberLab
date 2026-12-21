import type { Mission } from "@/domain/mission";
import type { SavedRun } from "@/domain/run";
import { Button } from "../ui/Button";
import { LoadingScreen } from "../ui/LoadingScreen";
import { StatusPage } from "../ui/StatusPage";
import { MissionView } from "./MissionView";
import { UnreadableRun } from "./UnreadableRun";
import { useMissionPlayer } from "./useMissionPlayer";

/** Écran d'une mission ; `run` : partie enregistrée, `null` pour une partie neuve. */
export function MissionScreen({ mission, run }: { mission: Mission; run: SavedRun | null }) {
  const { player, snapshot } = useMissionPlayer(mission.id, run);
  switch (snapshot.phase) {
    case "loading":
      return <LoadingScreen />;
    case "failed":
      return <EngineFailure />;
    case "unreadable":
      return <UnreadableRun mission={mission} sync={snapshot.sync} onRestart={() => player.restart()} />;
    case "playing":
      // Une nouvelle partie recrée la vue : onglet, briefing et saisie repartent de zéro.
      return <MissionView key={snapshot.runKey} mission={mission} player={player} snapshot={snapshot} />;
  }
}

function EngineFailure() {
  return (
    <StatusPage
      code="Erreur"
      title="Le moteur de jeu ne répond plus"
      actions={
        <Button variant="primary" onClick={() => window.location.reload()}>
          Recharger la page
        </Button>
      }
    >
      <p>Recharge la page pour reprendre ta partie là où elle a été sauvegardée.</p>
    </StatusPage>
  );
}
