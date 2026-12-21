import { Button } from "../ui/Button";
import { StatusPage } from "../ui/StatusPage";

/** Page qui n'a pas pu s'afficher. L'erreur elle-même n'est jamais montrée. */
export function ErrorPage({ onRetry = () => window.location.reload() }: { onRetry?: () => void }) {
  return (
    <StatusPage
      code="Erreur"
      title="Quelque chose s'est mal passé"
      actions={
        <>
          <Button variant="primary" onClick={onRetry}>
            Réessayer
          </Button>
          <Button href="/" variant="secondary">
            Retour aux missions
          </Button>
        </>
      }
    >
      <p>La page n&apos;a pas pu s&apos;afficher. Réessaie, ou reviens à la liste des missions.</p>
    </StatusPage>
  );
}
