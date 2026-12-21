import type { Mission } from "@/domain/mission";
import type { SavedRun } from "@/domain/run";
import { Button } from "../ui/Button";
import { LoadingScreen } from "../ui/LoadingScreen";
import { StatusPage } from "../ui/StatusPage";
import { MissionView } from "./MissionView";
import { UnreadableRun } from "./UnreadableRun";
import { useMissionPlayer } from "./useMissionPlayer";

type Props = {
  playerId: string;
  mission: Mission;
  /** Partie enregistrée, `null` pour une partie neuve. */
  run: SavedRun | null;
};

export function MissionScreen({ playerId, mission, run }: Props) {
  const { player, snapshot } = useMissionPlayer({ playerId, missionId: mission.id }, run);
  switch (snapshot.phase) {
    case "loading":
      return <LoadingScreen />;
    case "failed":
      return <EngineFailure reason={snapshot.reason} />;
    case "unreadable":
      return <UnreadableRun mission={mission} sync={snapshot.sync} onRestart={() => player.restart()} />;
    case "playing":
      // Une nouvelle partie recrée la vue : onglet, briefing et saisie repartent de zéro.
      return <MissionView key={snapshot.runKey} mission={mission} player={player} snapshot={snapshot} />;
  }
}

const ENGINE_FAILURES = {
  load: { title: "Le moteur de jeu n'a pas pu se charger", advice: "Vérifie ta connexion, puis recharge la page." },
  stopped: { title: "Le moteur de jeu ne répond plus", advice: "Recharge la page pour reprendre ta partie là où elle a été sauvegardée." },
};

function EngineFailure({ reason }: { reason: keyof typeof ENGINE_FAILURES }) {
  const { title, advice } = ENGINE_FAILURES[reason];
  return (
    <StatusPage
      code="Erreur"
      title={title}
      actions={
        <Button variant="primary" onClick={() => window.location.reload()}>
          Recharger la page
        </Button>
      }
    >
      <p>{advice}</p>
    </StatusPage>
  );
}
