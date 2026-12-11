"use client";

export type TabId = "mission" | "terminal" | "code" | "objectifs" | "correction";

/**
 * Quatre onglets : après la capture, « Objectifs » (tous faits, rappelés en tête du panneau) devient
 * « Correction ». `correcting` : partie capturée d'une mission qui a une phase de correction (une mission
 * du parcours Bases Linux garde « Objectifs »).
 */
function tabsFor(correcting: boolean): { id: TabId; label: string }[] {
  return [
    { id: "mission", label: "Mission" },
    { id: "terminal", label: "Terminal" },
    { id: "code", label: "Code" },
    correcting ? { id: "correction", label: "Correction" } : { id: "objectifs", label: "Objectifs" },
  ];
}

export function MobileTabs({ tab, onChange, correcting = false }: { tab: TabId; onChange: (t: TabId) => void; correcting?: boolean }) {
  return (
    <div
      role="tablist"
      aria-label="Sections de la mission"
      className="flex shrink-0 border-t border-trait bg-ardoise pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {tabsFor(correcting).map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onChange(t.id)}
          className={`min-h-12 min-w-0 flex-1 touch-manipulation border-t-2 px-1 text-base transition-colors hover:bg-trait/20 hover:text-papier ${
            tab === t.id ? "border-sodium font-bold text-papier" : "border-transparent text-brume"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
