import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { ScopeBand } from "./ScopeBand";

interface Props {
  title: string;
  scope: string[];
  actions?: ReactNode;
}

export function MissionHeader({ title, scope, actions }: Props) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-trait px-2 py-2 lg:flex-nowrap lg:px-3">
      <Button href="/" variant="ghost" className="-ml-1 shrink-0">
        ← Missions
      </Button>
      <h1 className="min-w-0 flex-1 truncate font-mono text-lg font-bold text-papier">{title}</h1>
      {actions}
      <div className="w-full lg:ml-auto lg:w-auto">
        <ScopeBand scope={scope} />
      </div>
    </header>
  );
}
