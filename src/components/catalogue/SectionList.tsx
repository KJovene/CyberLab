import type { Section } from "@/catalogue/filters";
import type { DashboardMission } from "@/server/progress";
import { MissionGrid } from "./ResultList";

type Props = {
  sections: readonly Section<DashboardMission>[];
  completedOn: Readonly<Record<string, string>>;
};

/** Ancre de la section d'un parcours (`/missions#parcours-bases-linux`, lien de l'accueil). */
export const parcoursSectionId = (id: string) => `parcours-${id}`;

/**
 * Vue sans recherche ni filtre : les parcours (avec leur progression, « 2/6 terminées »), puis une section par
 * thématique pour les missions hors parcours.
 */
export function SectionList({ sections, completedOn }: Props) {
  return (
    <div className="mt-4 grid gap-10">
      {sections.map((s) => {
        const titleId = `section-${s.kind}-${s.id}`;
        const done = s.items.filter((m) => m.state === "terminee").length;
        return (
          <section
            key={titleId}
            id={s.kind === "parcours" ? parcoursSectionId(s.id) : undefined}
            aria-labelledby={titleId}
            className="scroll-mt-6"
          >
            <p className="text-sm font-bold text-sodium">{s.kind === "parcours" ? "Parcours" : "Thématique"}</p>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id={titleId} className="text-lg font-bold text-papier">
                {s.titre}
              </h2>
              {s.kind === "parcours" ? (
                <p className={`text-base ${done === s.items.length ? "text-signal" : "text-brume"}`}>
                  <span className="font-mono">{`${done}/${s.items.length}`}</span> terminées
                </p>
              ) : null}
            </div>
            <p className="mt-1 max-w-[80ch] text-base text-brume">{s.description}</p>
            <MissionGrid missions={s.items} completedOn={completedOn} className="mt-4" />
          </section>
        );
      })}
    </div>
  );
}
