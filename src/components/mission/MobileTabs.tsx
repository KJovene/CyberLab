"use client";

export type TabId = "mission" | "terminal" | "objectifs";

const TABS: { id: TabId; label: string }[] = [
  { id: "mission", label: "Mission" },
  { id: "terminal", label: "Terminal" },
  { id: "objectifs", label: "Objectifs" },
];

export function MobileTabs({ tab, onChange }: { tab: TabId; onChange: (t: TabId) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Sections de la mission"
      className="flex shrink-0 border-t border-zinc-800 bg-zinc-900 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onChange(t.id)}
          className={`min-h-12 flex-1 touch-manipulation text-sm font-medium ${
            tab === t.id ? "bg-zinc-800 text-emerald-400" : "text-zinc-400"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
