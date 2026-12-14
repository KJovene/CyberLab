import { MissionGrid } from "@/components/catalogue/ResultList";
import type { DashboardMission } from "@/server/progress";

/** Missions proposées à la reprise, au plus. */
export const MAX_RESUMABLE = 3;

/** Missions en cours, la plus récemment jouée d'abord (date de dernière mise à jour de la partie), 3 au plus. */
export function resumable(missions: readonly DashboardMission[]): DashboardMission[] {
  return missions
    .filter((m) => m.state === "en-cours")
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.order - b.order)
    .slice(0, MAX_RESUMABLE);
}

/**
 * Accueil, « Reprendre » : les missions en cours (cartes habituelles, avec « Reprendre » et « Recommencer »).
 * Rien en cours : rien n'est affiché (pas de bloc vide).
 */
export function ResumeList({ missions }: { missions: readonly DashboardMission[] }) {
  const list = resumable(missions);
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="accueil-reprendre" className="mt-10">
      <h2 id="accueil-reprendre" className="text-lg font-bold text-papier">
        Reprendre
      </h2>
      {/* Une mission en cours n'a pas de date de réussite (`state` vaut « terminee » dès la première). */}
      <MissionGrid missions={list} completedOn={{}} className="mt-3" />
    </section>
  );
}
