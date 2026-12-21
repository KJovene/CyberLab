export type TabId = "mission" | "terminal" | "objectifs";

const TABS: readonly { id: TabId; label: string }[] = [
  { id: "mission", label: "Mission" },
  { id: "terminal", label: "Terminal" },
  { id: "objectifs", label: "Objectifs" },
];

/** Téléphone et tablette en hauteur : une section de la mission à la fois. */
export function MobileTabs({ tab, onChange }: { tab: TabId; onChange: (tab: TabId) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Sections de la mission"
      className="flex shrink-0 border-t border-trait bg-ardoise pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {TABS.map((t) => (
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
