import type { MissionDefinition } from "@/engine/game/missionTypes";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";

export function CapturedPanel({ debrief, onReplay }: { debrief: string; onReplay: () => void }) {
  return (
    <Panel title="Mission accomplie" tone="success">
      <p className="whitespace-pre-line text-base text-papier">{debrief}</p>
      <Button variant="primary" className="mt-4" onClick={onReplay}>
        Rejouer
      </Button>
    </Panel>
  );
}

export function GuidePanel({ guide }: { guide: string }) {
  return (
    <Panel title="Guide" tone="accent">
      <p className="whitespace-pre-line text-base text-papier">{guide}</p>
    </Panel>
  );
}

interface BriefingProps {
  def: Pick<MissionDefinition, "title" | "briefing">;
  open: boolean;
  onToggle: () => void;
}

export function BriefingPanel({ def, open, onToggle }: BriefingProps) {
  return (
    <details open={open} className="rounded-panel border border-trait bg-ardoise">
      <summary
        className="min-h-11 cursor-pointer px-4 py-3 text-base font-bold text-papier"
        onClick={(e) => {
          e.preventDefault();
          onToggle();
        }}
      >
        Briefing : {def.title}
      </summary>
      <p className="whitespace-pre-line px-4 pb-4 text-base text-brume">{def.briefing}</p>
    </details>
  );
}
