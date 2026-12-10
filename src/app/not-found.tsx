import { Button } from "@/components/ui/Button";
import { StatusPage } from "@/components/ui/StatusPage";

/** Adresse inconnue ou `notFound()` (mission inconnue…). Composant serveur : envoyé avec chaque page. */
export default function NotFound() {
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
