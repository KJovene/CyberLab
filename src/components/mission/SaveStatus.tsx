import type { SyncStatus } from "./useRunSync";

const DEFAULT_ERROR = "Sauvegarde impossible — nouvel essai à ta prochaine commande";

/** Statut discret de la sauvegarde ; la région `role="status"` est toujours présente (annonce polie). */
export function SaveStatus({ status, message, missionId }: { status: SyncStatus; message?: string; missionId: string }) {
  let content: React.ReactNode = null;
  if (status === "error") content = <span className="text-alerte">{message ?? DEFAULT_ERROR}</span>;
  else if (status === "expired")
    content = (
      <span className="text-alerte">
        Ta session a expiré —{" "}
        <a className="inline-flex min-h-11 items-center underline" href={`/connexion?retour=/missions/${missionId}`}>
          reconnecte-toi
        </a>
      </span>
    );
  else if (status === "saved") content = <span className="text-brume">Sauvegardé</span>;
  return (
    <p role="status" className="min-w-0 text-sm">
      {content}
    </p>
  );
}
