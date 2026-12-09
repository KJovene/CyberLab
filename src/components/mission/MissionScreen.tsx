"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { RunAction } from "@/engine/game/runActions";
import { MissionRun } from "@/engine/game/missionRun";
import { getMission } from "@/missions";
import { Terminal } from "@/components/terminal/Terminal";
import { BriefingPanel, CapturedPanel, GuidePanel } from "./MissionPanel";
import { MissionHeader } from "./MissionHeader";
import { RestartButton } from "./RestartButton";
import { SaveStatus } from "./SaveStatus";
import { useRunSync } from "./useRunSync";
import { MobileTabs, type TabId } from "./MobileTabs";
import { HintPanel, ObjectivesPanel, type HintView } from "./ObjectivesPanel";

export function MissionScreen({ missionId, initialActions = [] }: { missionId: string; initialActions?: RunAction[] }) {
  // Chaque « Rejouer » / « Recommencer » change la clé : tout l'état (run, terminal, onglet, indice) est recréé.
  const [runKey, setRunKey] = useState(0);
  // La partie ne peut être recréée que côté client (horloge) : serveur et première passe d'hydratation
  // rendent une partie neuve, puis la partie sauvegardée est rejouée une fois hydraté.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  return (
    <MissionView
      key={`${runKey}-${hydrated}`}
      missionId={missionId}
      hydrated={hydrated}
      initialActions={hydrated && runKey === 0 ? initialActions : []}
      onReplay={() => setRunKey((k) => k + 1)}
    />
  );
}

interface ViewProps {
  missionId: string;
  hydrated: boolean;
  initialActions: RunAction[];
  onReplay: () => void;
}

function MissionView({ missionId, hydrated, initialActions, onReplay }: ViewProps) {
  const def = getMission(missionId);
  if (!def) throw new Error(`Mission inconnue : ${missionId}`);

  const [run] = useState(() => MissionRun.restore(def, initialActions));
  const sync = useRunSync(run, missionId);
  const [, setVersion] = useState(0);
  const [tab, setTab] = useState<TabId>("mission");
  const [hintState, setHintState] = useState<(HintView & { objectiveId: string }) | null>(null);
  const [briefingOpen, setBriefingOpen] = useState(true);
  const [briefingAutoClosed, setBriefingAutoClosed] = useState(false);

  useEffect(() => run.subscribe(() => setVersion((v) => v + 1)), [run]);

  // Efface la sauvegarde (après l'envoi en cours) puis repart d'une partie neuve ; en cas d'échec, rien ne change.
  const restart = async () => {
    if (await sync.restart()) onReplay();
  };

  const objectives = run.objectives();
  const captured = run.phase() === "captured";
  const current = objectives.find((o) => o.current);
  // Un indice n'est montré que tant que son objectif est l'objectif courant.
  const hint = hintState && hintState.objectiveId === current?.id ? hintState : null;

  // Briefing ouvert tant qu'aucune commande n'a été tapée ; replié une seule fois ensuite.
  const typed = run.session.history.length > 0;
  if (typed && !briefingAutoClosed) {
    setBriefingAutoClosed(true);
    setBriefingOpen(false);
  }

  const show = (t: TabId) => (tab === t ? "" : "hidden lg:block");
  const guide = captured ? undefined : current?.guide;

  return (
    <div
      data-hydrated={hydrated}
      className="flex h-[100dvh] flex-col bg-encre pt-[env(safe-area-inset-top)]"
    >
      <MissionHeader
        title={def.title}
        scope={def.scope}
        actions={
          <>
            <SaveStatus status={sync.status} message={sync.message} missionId={missionId} />
            <RestartButton onConfirm={restart} />
          </>
        }
      />
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className={`relative min-h-0 flex-1 flex-col p-2 lg:flex lg:w-2/3 lg:flex-none lg:p-3 ${tab === "terminal" ? "flex" : "hidden"}`}>
          {captured && (
            <p className="mb-2 rounded-control border border-signal bg-ardoise px-3 py-2 text-base text-signal lg:hidden">
              Mission accomplie ! Retrouve le débrief dans l’onglet Mission.
            </p>
          )}
          <Terminal run={run} className="min-h-0 flex-1" />
        </div>
        <aside
          // `relative` : les éléments en position absolue (ex. textes `sr-only`) restent
          // contenus dans le panneau qui défile au lieu d'agrandir toute la page.
          className={`relative min-h-0 flex-1 overflow-y-auto p-3 lg:block lg:w-1/3 lg:flex-none lg:border-l lg:border-trait ${tab === "terminal" ? "hidden" : ""}`}
        >
          <div className="space-y-4">
            {captured && (
              <div className={show("mission")}>
                <CapturedPanel debrief={def.debrief} onReplay={restart} />
              </div>
            )}
            <div className={show("objectifs")}>
              <ObjectivesPanel objectives={objectives} />
            </div>
            <div className={show("objectifs")}>
              <HintPanel
                hint={hint}
                canHint={!!current}
                onHint={() => {
                  const h = run.requestHint();
                  setHintState(h && current ? { ...h, objectiveId: current.id } : null);
                }}
              />
            </div>
            {guide && (
              <div className={show("mission")}>
                <GuidePanel guide={guide} />
              </div>
            )}
            <div className={show("mission")}>
              <BriefingPanel def={def} open={briefingOpen} onToggle={() => setBriefingOpen((o) => !o)} />
            </div>
          </div>
        </aside>
      </main>
      <MobileTabs tab={tab} onChange={setTab} />
    </div>
  );
}
