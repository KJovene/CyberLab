import type { MissionDefinition } from "@/engine/game/missionTypes";
import { Panel } from "@/components/ui/Panel";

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
        className="min-h-11 cursor-pointer rounded-panel px-4 py-3 text-base font-bold text-papier transition-colors hover:bg-trait/20"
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
