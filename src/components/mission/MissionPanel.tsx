import type { MissionDefinition } from "@/engine/game/missionTypes";

interface Props {
  def: MissionDefinition;
  captured: boolean;
  guide?: string;
  onReplay: () => void;
}

export function MissionPanel({ def, captured, guide, onReplay }: Props) {
  return (
    <div className="space-y-4">
      {captured && (
        <section aria-label="Mission accomplie" className="rounded-lg border border-emerald-600 bg-emerald-950 p-4">
          <h2 className="text-lg font-semibold text-emerald-300">Mission accomplie</h2>
          <p className="mt-2 whitespace-pre-line text-sm text-zinc-200">{def.debrief}</p>
          <button
            type="button"
            onClick={onReplay}
            className="mt-4 min-h-11 rounded bg-emerald-600 px-4 text-sm font-medium text-white touch-manipulation hover:bg-emerald-500"
          >
            Rejouer
          </button>
        </section>
      )}
      <details open className="rounded-lg border border-zinc-800 bg-zinc-900">
        <summary className="min-h-11 cursor-pointer px-4 py-3 font-medium">Briefing : {def.title}</summary>
        <p className="whitespace-pre-line px-4 pb-4 text-sm text-zinc-300">{def.briefing}</p>
      </details>
      {guide && !captured && (
        <section aria-label="Guide" className="rounded-lg border border-sky-800 bg-sky-950/40 p-4">
          <h2 className="font-medium text-sky-300">Guide</h2>
          <p className="mt-2 whitespace-pre-line text-sm text-zinc-200">{guide}</p>
        </section>
      )}
    </div>
  );
}
