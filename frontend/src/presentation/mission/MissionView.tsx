import { useState } from "react";
import type { MissionPlayer, MissionSnapshot } from "@/application/MissionPlayer";
import type { Mission } from "@/domain/mission";
import { TerminalView } from "../terminal/TerminalView";
import { MissionHeader } from "./MissionHeader";
import { BriefingPanel, GuidePanel } from "./MissionPanel";
import { MissionPanels } from "./MissionPanels";
import { MobileTabs, type TabId } from "./MobileTabs";
import { HintPanel, ObjectivesPanel } from "./ObjectivesPanel";
import { RestartButton } from "./RestartButton";
import { SaveStatus } from "./SaveStatus";

type Props = {
  mission: Mission;
  player: MissionPlayer;
  snapshot: Extract<MissionSnapshot, { phase: "playing" }>;
};

/** Mission en cours : terminal, objectifs, indices, guide et ordre de mission. */
export function MissionView({ mission, player, snapshot: { game, sync, engineStopped } }: Props) {
  const [tab, setTab] = useState<TabId>("mission");
  /** Choix du joueur ; sans lui, le briefing est ouvert tant qu'aucune commande n'a été tapée. */
  const [briefingChoice, setBriefingChoice] = useState<boolean | null>(null);
  const hasTyped = game.history.length > 0;
  const [hadTyped, setHadTyped] = useState(hasTyped);
  if (hasTyped && !hadTyped) {
    // Première commande : le briefing se replie, même rouvert avant ; ensuite, seul le joueur décide.
    setHadTyped(true);
    setBriefingChoice(null);
  }
  const isBriefingOpen = briefingChoice ?? !hasTyped;

  const { objectives, phase } = game.state;
  const isCaptured = phase === "captured";
  const current = objectives.find((objective) => objective.current);
  const shownIn = (section: TabId) => (tab === section ? "" : "hidden lg:block");

  return (
    // `data-hydrated` : mission prête à jouer, attendu par les tests navigateur.
    <div data-hydrated className="flex h-[100dvh] flex-col bg-encre pt-[env(safe-area-inset-top)]">
      <MissionHeader
        title={mission.title}
        scope={mission.scope}
        actions={
          <>
            <SaveStatus state={sync} missionPath={`/missions/${mission.id}`} />
            <RestartButton onConfirm={() => player.restart()} />
          </>
        }
      />
      {engineStopped && (
        <p role="alert" className="m-2 mb-0 shrink-0 rounded-control border border-alerte bg-ardoise px-3 py-2 text-base text-alerte lg:m-3 lg:mb-0">
          Le moteur de jeu s&apos;est arrêté, puis il a redémarré. Ta partie est intacte, mais ta dernière action n&apos;a pas
          été prise en compte.
        </p>
      )}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <MissionPanels
          shown={tab === "terminal" ? "main" : "side"}
          main={
            <>
              {isCaptured && (
                <p className="mb-2 rounded-control border border-signal bg-ardoise px-3 py-2 text-base text-signal lg:hidden">
                  Mission accomplie !
                </p>
              )}
              <TerminalView
                lines={game.screen.lines}
                prompt={game.prompt}
                isMasked={game.isInputMasked}
                history={game.history}
                onSubmit={(line) => player.execute(line)}
                onInterrupt={(line) => player.interrupt(line)}
                onClear={() => player.clearScreen()}
                className="min-h-0 flex-1"
              />
            </>
          }
          side={
            <div className="space-y-4">
              <div className={shownIn("objectifs")}>
                <ObjectivesPanel objectives={objectives} />
              </div>
              {!isCaptured && (
                <div className={shownIn("objectifs")}>
                  <HintPanel hint={game.hint} canHint={current !== undefined} onHint={() => player.requestHint()} />
                </div>
              )}
              {current?.guide && !isCaptured && (
                <div className={shownIn("mission")}>
                  <GuidePanel guide={current.guide} />
                </div>
              )}
              <div className={shownIn("mission")}>
                <BriefingPanel mission={mission} open={isBriefingOpen} onToggle={() => setBriefingChoice(!isBriefingOpen)} />
              </div>
            </div>
          }
        />
      </main>
      <MobileTabs tab={tab} onChange={setTab} />
    </div>
  );
}
