export interface ObjectiveView {
  id: string;
  label: string;
  done: boolean;
  current: boolean;
}

export interface HintView {
  level: number;
  objectiveLabel: string;
  text: string;
}

interface Props {
  objectives: ObjectiveView[];
  hint: HintView | null;
  canHint: boolean;
  onHint: () => void;
}

export function ObjectivesPanel({ objectives, hint, canHint, onHint }: Props) {
  return (
    <div className="space-y-4">
      <section aria-label="Objectifs" className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="font-medium">Objectifs</h2>
        <ol className="mt-3 space-y-2">
          {objectives.map((o) => (
            <li
              key={o.id}
              data-done={o.done}
              data-current={o.current}
              className={`flex gap-2 rounded px-2 py-1 text-sm ${
                o.current ? "bg-zinc-800 font-medium text-zinc-50" : o.done ? "text-zinc-400" : "text-zinc-500"
              }`}
            >
              <span aria-hidden="true" className={o.done ? "text-emerald-400" : ""}>
                {o.done ? "✓" : "○"}
              </span>
              <span>
                {o.label}
                {o.done && <span className="sr-only"> (fait)</span>}
                {o.current && <span className="sr-only"> (en cours)</span>}
              </span>
            </li>
          ))}
        </ol>
      </section>
      <section aria-label="Indice">
        <button
          type="button"
          onClick={onHint}
          disabled={!canHint}
          className="min-h-11 rounded border border-zinc-700 bg-zinc-800 px-4 text-sm font-medium touch-manipulation hover:bg-zinc-700 disabled:opacity-50"
        >
          Demander un indice
        </button>
        {hint && (
          <p role="status" aria-label="Dernier indice" className="mt-3 rounded-lg border border-amber-800 bg-amber-950/40 p-3 text-sm text-amber-100">
            <span className="block font-medium">
              Indice {hint.level}/3 – {hint.objectiveLabel}
            </span>
            {hint.text}
          </p>
        )}
      </section>
    </div>
  );
}
