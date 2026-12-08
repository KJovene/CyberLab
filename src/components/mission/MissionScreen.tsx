"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { MissionRun } from "@/engine/game/missionRun";
import { getMission } from "@/missions";
import { Terminal } from "@/components/terminal/Terminal";
import { MissionPanel } from "./MissionPanel";
import { MobileTabs, type TabId } from "./MobileTabs";
import { ObjectivesPanel, type HintView } from "./ObjectivesPanel";

export function MissionScreen({ missionId }: { missionId: string }) {
  // Chaque « Rejouer » change la clé : tout l'état (run, terminal, onglet, indice) est recréé.
  const [runKey, setRunKey] = useState(0);
  return <MissionView key={runKey} missionId={missionId} onReplay={() => setRunKey((k) => k + 1)} />;
}

function MissionView({ missionId, onReplay }: { missionId: string; onReplay: () => void }) {
  const def = getMission(missionId);
  if (!def) throw new Error(`Mission inconnue : ${missionId}`);

  const [run] = useState(() => new MissionRun(def));
  const [, setVersion] = useState(0);
  const [tab, setTab] = useState<TabId>("mission");
  const [hintState, setHintState] = useState<(HintView & { objectiveId: string }) | null>(null);
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  useEffect(() => run.subscribe(() => setVersion((v) => v + 1)), [run]);

  const objectives = run.objectives();
  const captured = run.phase() === "captured";
  const current = objectives.find((o) => o.current);
  // Un indice n'est montré que tant que son objectif est l'objectif courant.
  const hint = hintState && hintState.objectiveId === current?.id ? hintState : null;

  const show = (t: TabId) => (tab === t ? "" : "hidden lg:block");

  return (
    <div
      data-hydrated={hydrated}
      className="flex h-[100dvh] flex-col bg-zinc-950 pt-[env(safe-area-inset-top)] lg:flex-row"
    >
      <div className={`relative min-h-0 flex-1 flex-col p-2 lg:flex lg:w-2/3 lg:flex-none lg:p-3 ${tab === "terminal" ? "flex" : "hidden"}`}>
        {captured && (
          <p className="mb-2 rounded bg-emerald-950 px-3 py-2 text-sm text-emerald-300 lg:hidden">
            Mission accomplie ! Retrouve le débrief dans l’onglet Mission.
          </p>
        )}
        <Terminal run={run} className="min-h-0 flex-1" />
      </div>
      <aside
        // `relative` : les éléments en position absolue (ex. textes `sr-only`) restent
        // contenus dans le panneau qui défile au lieu d'agrandir toute la page.
        className={`relative min-h-0 flex-1 overflow-y-auto p-3 lg:block lg:w-1/3 lg:flex-none lg:border-l lg:border-zinc-800 ${tab === "terminal" ? "hidden" : ""}`}
      >
        <div className="space-y-4">
          <div className={show("mission")}>
            <MissionPanel
              def={def}
              captured={captured}
              guide={objectives.find((o) => o.current)?.guide}
              onReplay={onReplay}
            />
          </div>
          <div className={show("objectifs")}>
            <ObjectivesPanel
              objectives={objectives}
              hint={hint}
              canHint={!!current}
              onHint={() => {
                const h = run.requestHint();
                setHintState(h && current ? { ...h, objectiveId: current.id } : null);
              }}
            />
          </div>
        </div>
      </aside>
      <MobileTabs tab={tab} onChange={setTab} />
    </div>
  );
}
