"use client";

import { Button } from "@/components/ui/Button";
import { StatusPage } from "@/components/ui/StatusPage";

type Props = {
  /** Valeur lancée : jamais affichée (ni message, ni `digest`, ni pile). */
  error: unknown;
  /** Recharge les données du segment puis le rend de nouveau. */
  retry: () => void;
};

/** Erreur inattendue pendant le rendu d'une page (sous la mise en page racine). */
export default function ErrorPage({ retry }: Props) {
  return (
    <StatusPage
      code="Erreur"
      title="Quelque chose s'est mal passé"
      actions={
        <>
          <Button variant="primary" onClick={() => retry()}>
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
