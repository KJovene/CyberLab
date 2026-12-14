import { useId } from "react";
import { MissionCard } from "@/components/home/MissionCard";
import type { DashboardMission } from "@/server/progress";

type GridProps = {
  missions: readonly DashboardMission[];
  /** Date de réussite de chaque mission terminée, déjà formatée par le serveur. */
  completedOn: Readonly<Record<string, string>>;
  className?: string;
};

/**
 * Grille de cartes : autant de colonnes d'au moins 19 rem que la largeur le permet — trois à 1280 px barre
 * latérale dépliée, une seule sur téléphone ; une carte seule garde la largeur d'une colonne.
 */
export function MissionGrid({ missions, completedOn, className = "" }: GridProps) {
  return (
    <ol className={`grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4 ${className}`}>
      {missions.map((m) => (
        <li key={m.id} className="grid">
          <MissionCard mission={m} completedOn={completedOn[m.id] ?? null} />
        </li>
      ))}
    </ol>
  );
}

/** Résultats d'une recherche ou de filtres : liste plate, dans l'ordre reçu (pertinence, ou niveau puis ordre). */
export function ResultList({ missions, completedOn }: Omit<GridProps, "className">) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="mt-4">
      <h2 id={titleId} className="sr-only">
        Résultats
      </h2>
      <MissionGrid missions={missions} completedOn={completedOn} />
    </section>
  );
}
