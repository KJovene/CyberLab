import { Button } from "../ui/Button";
import { StatusPage } from "../ui/StatusPage";
import { usePageTitle } from "../ui/usePageTitle";

/** Adresse ou mission inconnue. */
export function NotFoundPage() {
  usePageTitle();
  return (
    <StatusPage
      code="Erreur 404"
      title="Page introuvable"
      actions={
        <Button href="/" variant="primary">
          Retour aux missions
        </Button>
      }
    >
      <p>Cette adresse ne mène à aucune page de CyberLab. Vérifie le lien, ou reprends depuis la liste des missions.</p>
    </StatusPage>
  );
}
