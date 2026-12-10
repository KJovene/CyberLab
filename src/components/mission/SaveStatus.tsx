import type { SyncStatus } from "./useRunSync";

const DEFAULT_ERROR = "Sauvegarde impossible — nouvel essai à ta prochaine commande";

/** Statut discret de la sauvegarde ; la région `role="status"` est toujours présente (annonce polie). */
export function SaveStatus({ status, message }: { status: SyncStatus; message?: string }) {
  let content: React.ReactNode = null;
  if (status === "error") content = <span className="text-alerte">{message ?? DEFAULT_ERROR}</span>;
  else if (status === "expired")
    // Nouvel onglet : les actions non sauvegardées restent dans celui-ci et partent à la commande suivante.
    // Sans `retour` : l'autre onglet s'ouvre sur le tableau de bord, pas sur une copie plus ancienne de la mission.
    content = (
      <span className="text-alerte">
        Ta session a expiré —{" "}
        <a className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-papier hover:decoration-2" href="/connexion" target="_blank" rel="noopener">
          reconnecte-toi dans un nouvel onglet
        </a>
        , puis reviens ici : ta partie sera sauvegardée à ta prochaine commande.
      </span>
    );
  else if (status === "saved") content = <span className="text-brume">Sauvegardé</span>;
  return (
    <p role="status" className="min-w-0 text-sm">
      {content}
    </p>
  );
}
