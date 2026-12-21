import type { SyncFailure, SyncState } from "@/application/RunSynchronizer";
import { RECONNECT_PATH, switchAccountPath } from "@/domain/returnPath";

type Props = { state: SyncState; missionPath: string };

const RESTART_FAILED = "Impossible de recommencer — vérifie ta connexion et réessaie.";

const LINK = "inline-flex min-h-11 items-center underline underline-offset-2 hover:text-papier hover:decoration-2";

const FAILURES: Record<Exclude<SyncFailure, "otherPlayer">, string> = {
  unavailable: "Sauvegarde impossible pour l'instant. Nouvel essai automatique.",
  tooLong: "Cette partie est trop longue pour être sauvegardée. Recommence-la pour continuer à sauvegarder.",
  tooHeavy:
    "Cette partie est devenue trop longue à vérifier pour être sauvegardée : recommence la mission pour sauvegarder à nouveau ta progression.",
  invalid: "Une commande de cette partie est invalide : la sauvegarde est suspendue. Recommence la partie pour la reprendre.",
  restarted: "Cette partie a été recommencée dans un autre onglet : recharge la page pour continuer à sauvegarder.",
  resetFailed: RESTART_FAILED,
};

/** Message d'un état de la sauvegarde ; `missionPath` : où revenir après un changement de compte. */
export function SaveMessage({ state, missionPath }: Props) {
  switch (state.status) {
    case "error":
      if (state.reason === "otherPlayer") {
        return (
          <span className="text-alerte">
            Tu es connecté avec un autre compte : cette partie n&apos;est plus sauvegardée.{" "}
            <a className={LINK} href={switchAccountPath(missionPath)}>
              Connecte-toi avec ton compte
            </a>{" "}
            pour la reprendre.
          </span>
        );
      }
      return <span className="text-alerte">{FAILURES[state.reason]}</span>;
    case "expired":
      // Nouvel onglet : les actions non sauvegardées restent dans celui-ci et partent quand le joueur y revient.
      return (
        <span className="text-alerte">
          Ta session a expiré —{" "}
          <a className={LINK} href={RECONNECT_PATH} target="_blank" rel="noopener">
            reconnecte-toi dans un nouvel onglet
          </a>
          , puis reviens ici : ta partie se sauvegardera toute seule.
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
export function SaveStatus(props: Props) {
  return (
    <p role="status" className="min-w-0 text-sm">
      <SaveMessage {...props} />
    </p>
  );
}
