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
      <h1 className="min-w-[8rem] flex-1 truncate font-mono text-lg font-bold text-papier">{title}</h1>
      {/* Sous `lg` : périmètre et actions sur leur propre rangée ; dès `lg`, tout est sur une seule ligne. */}
      <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 lg:contents">
        <div className="min-w-0 flex-1 lg:order-3 lg:ml-auto lg:flex-none">
          <ScopeBand scope={scope} />
        </div>
        {actions && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 lg:order-2">{actions}</div>}
      </div>
    </header>
  );
}
