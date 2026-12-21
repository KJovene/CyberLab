import type { SyncState } from "@/application/RunSynchronizer";
import type { Mission } from "@/domain/mission";
import { Button } from "../ui/Button";
import { MissionHeader } from "./MissionHeader";
import { RestartButton } from "./RestartButton";
import { RESTART_FAILED } from "./SaveStatus";

type Props = { mission: Mission; sync: SyncState; onRestart: () => Promise<void> };

/** Partie enregistrée illisible : ni terminal ni sauvegarde automatique, elle n'est jamais écrasée d'office. */
export function UnreadableRun({ mission, sync, onRestart }: Props) {
  const hasFailed = sync.status === "error" || sync.status === "expired";
  return (
    <div data-hydrated className="flex h-[100dvh] flex-col bg-encre pt-[env(safe-area-inset-top)]">
      <MissionHeader title={mission.title} scope={mission.scope} />
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-xl space-y-3 rounded-panel border border-alerte bg-ardoise p-4">
          <p className="text-base font-bold text-papier">Cette partie sauvegardée n&apos;a pas pu être relue.</p>
          <p className="text-base text-brume">
            Elle reste enregistrée telle quelle : rien n&apos;est effacé tant que tu ne choisis pas de recommencer. Ta
            réussite et ton XP sont conservées dans tous les cas.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <RestartButton onConfirm={onRestart} variant="primary" />
            <Button href="/" variant="secondary">
              Retour aux missions
            </Button>
          </div>
          {hasFailed && (
            <p role="alert" className="text-sm text-alerte">
              {RESTART_FAILED}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
