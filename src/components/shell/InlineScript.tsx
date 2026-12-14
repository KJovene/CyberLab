"use client";

/**
 * Script exécuté pendant la lecture du HTML (chargement complet, rechargement), avant le premier
 * affichage. Rendu côté client (navigation interne), il devient `text/plain` : jamais exécuté, et React
 * n'avertit pas d'une balise script rendue par le client. Voir le guide de Next « Preventing flash before
 * hydration » (node_modules/next/dist/docs/app/guides/preventing-flash-before-hydration.md).
 */
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
