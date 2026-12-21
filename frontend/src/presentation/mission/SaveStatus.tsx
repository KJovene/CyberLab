import type { SyncFailure, SyncState } from "@/application/RunSynchronizer";
import { loginPath } from "@/domain/returnPath";

export const RESTART_FAILED = "Impossible de recommencer — vérifie ta connexion et réessaie.";

const FAILURES: Record<SyncFailure, string> = {
  unreachable: "Sauvegarde impossible — nouvel essai à ta prochaine commande",
  busy: "Sauvegarde momentanément impossible — nouvel essai à ta prochaine commande.",
  tooLong: "Cette partie est trop longue pour être sauvegardée. Recommence-la pour continuer à sauvegarder.",
  tooHeavy:
    "Cette partie est devenue trop longue à vérifier pour être sauvegardée : recommence la mission pour sauvegarder à nouveau ta progression.",
  invalid: "Une commande de cette partie est invalide : la sauvegarde est suspendue. Recommence la partie pour la reprendre.",
  restarted: "Cette partie a été recommencée dans un autre onglet : recharge la page pour continuer à sauvegarder.",
  resetFailed: RESTART_FAILED,
};

function content(state: SyncState, missionPath: string) {
  switch (state.status) {
    case "error":
      return <span className="text-alerte">{FAILURES[state.reason]}</span>;
    case "expired":
      // Nouvel onglet : les actions non sauvegardées restent dans celui-ci et partent à la commande suivante.
      return (
        <span className="text-alerte">
          Ta session a expiré —{" "}
          <a
            className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-papier hover:decoration-2"
            href={loginPath(missionPath)}
            target="_blank"
            rel="noopener"
          >
            reconnecte-toi dans un nouvel onglet
          </a>
          , puis reviens ici : ta partie sera sauvegardée à ta prochaine commande.
        </span>
      );
    case "saved":
      return <span className="text-brume">Sauvegardé</span>;
    case "idle":
    case "saving":
      return null;
  }
}

/** Statut discret de la sauvegarde ; la région `role="status"` est toujours présente (annonce polie). */
export function SaveStatus({ state, missionPath }: { state: SyncState; missionPath: string }) {
  return (
    <p role="status" className="min-w-0 text-sm">
      {content(state, missionPath)}
    </p>
  );
}
