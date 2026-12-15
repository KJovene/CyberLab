import type { MouseEvent } from "react";
import { emptyFilters, serializeFilters, type Section } from "@/catalogue/filters";
import type { ThematiqueId } from "@/catalogue/thematiques";
import { ChevronDownIcon } from "@/components/shell/icons";
import type { DashboardMission } from "@/server/progress";
import { MissionGrid } from "./ResultList";

type Props = {
  sections: readonly Section<DashboardMission>[];
  completedOn: Readonly<Record<string, string>>;
  /** Applique le filtre de la thématique (lien « Voir toutes les missions … »), comme la case cochée. */
  onShowThematique: (id: ThematiqueId) => void;
};

/** Cartes affichées au plus dans une section de thématique (Ruling P9-R11) ; les parcours restent complets. */
export const SECTION_LIMIT = 6;

/**
 * Attribut (`data-sur-place`) d'un lien que la page traite elle-même, sans la quitter : l'écriture différée de
 * la recherche n'attend pas de navigation.
 */
export const IN_PAGE_LINK = "data-sur-place";

/** Ancre de la section d'un parcours (`/missions#parcours-bases-linux`, lien de l'accueil). */
export const parcoursSectionId = (id: string) => `parcours-${id}`;

/**
 * Vue sans recherche ni filtre : les parcours (avec leur progression, « 2/6 terminées »), complets, puis une
 * section par thématique pour les missions hors parcours : `SECTION_LIMIT` cartes au plus, suivies du lien
 * « Voir toutes les missions <thématique> » qui applique le filtre de la thématique (nouvelle entrée d'historique).
 */
export function SectionList({ sections, completedOn, onShowThematique }: Props) {
  return (
    <div className="mt-4 grid gap-10">
      {sections.map((s) => {
        const titleId = `section-${s.kind}-${s.id}`;
        const done = s.items.filter((m) => m.state === "terminee").length;
        // Thématique dont une partie seulement est affichée.
        const more = s.kind === "thematique" && s.items.length > SECTION_LIMIT ? s.id : null;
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
            {/* Toute la largeur de la section ; `text-pretty` évite un mot seul sur la dernière ligne. */}
            <p className="mt-1 text-base text-pretty text-brume">{s.description}</p>
            <MissionGrid missions={more ? s.items.slice(0, SECTION_LIMIT) : s.items} completedOn={completedOn} className="mt-4" />
            {more ? (
              // Lien réel (nouvel onglet, sans JavaScript) ; un clic simple applique le filtre sur place.
              <a
                data-sur-place=""
                href={`/missions?${serializeFilters({ ...emptyFilters(), thematique: [more] })}`}
                onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  onShowThematique(more);
                }}
                className="-ml-2 mt-3 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-base text-sodium underline-offset-4 transition-colors hover:bg-trait/20 hover:underline"
              >
                {`Voir toutes les missions ${s.titre}`}
                <ChevronDownIcon aria-hidden="true" className="size-4 -rotate-90" />
              </a>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
