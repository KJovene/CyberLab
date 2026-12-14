import Link from "next/link";
import { PARCOURS, type Parcours } from "@/catalogue/parcours";
import { parcoursSectionId } from "@/components/catalogue/SectionList";
import { ChevronDownIcon } from "@/components/shell/icons";
import { Button } from "@/components/ui/Button";
import type { DashboardMission } from "@/server/progress";

type Props = { missions: readonly DashboardMission[] };

/**
 * Accueil, « Tes parcours » : progression de chaque parcours (« 2/6 terminées » et barre) et lien vers sa
 * prochaine mission non terminée ; un parcours terminé reste affiché, marqué « Terminé », avec un lien vers sa
 * section de la page Missions. Mission visée : celle du parcours en cours (la plus récemment jouée) s'il y en a
 * une, sinon la première non terminée dans l'ordre du parcours. Nouveau joueur (aucune mission commencée ni terminée) : « Premiers pas » est
 * mis en avant comme point de départ. En tête, le lien « Toutes les missions ».
 */
export function ParcoursList({ missions }: Props) {
  const byId = new Map(missions.map((m) => [m.id, m]));
  const newPlayer = missions.every((m) => m.state === "nouvelle");
  return (
    <section aria-labelledby="accueil-parcours" className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="accueil-parcours" className="text-lg font-bold text-papier">
          Tes parcours
        </h2>
        {/* Lien de navigation (pas une action) : texte Sodium et flèche, souligné au survol. */}
        <Link
          href="/missions"
          className="-mr-2 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-base text-sodium underline-offset-4 transition-colors hover:bg-trait/20 hover:underline"
        >
          Toutes les missions
          <ChevronDownIcon aria-hidden="true" className="size-4 -rotate-90" />
        </Link>
      </div>
      {/* Autant de colonnes d'au moins 22 rem que la largeur le permet (une seule sur téléphone). */}
      <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4">
        {PARCOURS.map((p) => {
          const items = p.missions.flatMap((id) => byId.get(id) ?? []);
          if (items.length === 0) return null;
          return (
            <li key={p.id} className="grid">
              <ParcoursCard parcours={p} items={items} highlight={newPlayer && p.id === "premiers-pas"} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ParcoursCard({ parcours: p, items, highlight }: { parcours: Parcours; items: DashboardMission[]; highlight: boolean }) {
  const titleId = `accueil-parcours-${p.id}`;
  const total = items.length;
  const done = items.filter((m) => m.state === "terminee").length;
  const unfinished = items.filter((m) => m.state !== "terminee");
  const inProgress = unfinished
    .filter((m) => m.state === "en-cours")
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
  const next = inProgress ?? unfinished[0];
  // Commencé : une de ses missions est en cours ou terminée.
  const begun = items.some((m) => m.state !== "nouvelle");
  const percent = Math.round((done / total) * 100);
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className={`flex flex-col rounded-panel border bg-ardoise p-4 ${highlight ? "border-sodium" : next ? "border-trait" : "border-signal"}`}
    >
      <p className="text-sm font-bold text-sodium">{highlight ? "Commence ici" : "Parcours"}</p>
      <h3 id={titleId} className="text-lg font-bold text-papier">
        {p.titre}
      </h3>
      <p className="mt-1 text-base text-brume">{p.description}</p>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <p className={next ? "text-brume" : "text-signal"}>
          <span className="font-mono">{`${done}/${total}`}</span> terminées
        </p>
        {next ? null : <p className="font-bold text-signal">Terminé</p>}
      </div>
      <div
        role="progressbar"
        aria-label={`Progression du parcours ${p.titre}`}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={`${done} ${done > 1 ? "missions terminées" : "mission terminée"} sur ${total}`}
        className="mt-2 h-2 overflow-hidden rounded-control bg-encre"
      >
        <div className={`h-full ${next ? "bg-sodium" : "bg-signal"}`} style={{ width: `${percent}%` }} />
      </div>
      <div className="mt-auto pt-4">
        {next ? (
          <Button variant={highlight ? "primary" : "secondary"} href={`/missions/${next.id}`} className="max-w-full text-left">
            {`${begun ? "Continuer" : "Commencer"} : ${next.title}`}
          </Button>
        ) : (
          <Button variant="secondary" href={`/missions#${parcoursSectionId(p.id)}`} aria-describedby={titleId}>
            Voir le parcours
          </Button>
        )}
      </div>
    </div>
  );
}
