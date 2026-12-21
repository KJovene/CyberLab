import type { Hint, ObjectiveState } from "@/domain/generated";
import { Button } from "../ui/Button";
import { Panel } from "../ui/Panel";

export function ObjectivesPanel({ objectives }: { objectives: readonly ObjectiveState[] }) {
  return (
    <Panel title="Objectifs">
      <ol className="space-y-2">
        {objectives.map((o, i) => (
          <li
            key={o.id}
            data-done={o.done}
            data-current={o.current}
            className={`flex gap-3 rounded-control px-2 py-1.5 text-base transition-colors ${
              o.current
                ? "border border-sodium bg-sodium/15 font-bold text-papier"
                : o.done
                  ? "border border-transparent text-signal"
                  : "border border-transparent text-brume"
            }`}
          >
            <span aria-hidden="true" className="w-5 shrink-0 text-right font-mono">
              {o.done ? "✓" : i + 1}
            </span>
            <span>
              {o.label}
              {o.done && <span className="sr-only"> (fait)</span>}
              {o.current && <span className="sr-only"> (en cours)</span>}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

interface HintProps {
  hint: Hint | null;
  canHint: boolean;
  onHint: () => void;
}

export function HintPanel({ hint, canHint, onHint }: HintProps) {
  return (
    <section aria-label="Indice">
      <Button onClick={onHint} disabled={!canHint}>
        Demander un indice
      </Button>
      {hint && (
        <p
          role="status"
          aria-label="Dernier indice"
          className="mt-3 rounded-panel border border-sodium bg-sodium/10 p-3 text-base text-papier"
        >
          <span className="block font-bold">
            Indice {hint.level}/3 – {hint.objectiveLabel}
          </span>
          {hint.text}
        </p>
      )}
    </section>
  );
}
