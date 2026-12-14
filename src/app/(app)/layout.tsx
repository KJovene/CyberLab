import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { PlayerName } from "@/components/shell/PlayerName";

/**
 * Pages connectées (missions, Atelier, paramètres) : barre latérale (tablette, ordinateur) ou tiroir
 * (téléphone). Les pages de connexion et d'inscription, dans `(auth)`, n'en ont pas.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell
      account={
        // Nom du joueur : lit la session, sous `<Suspense>` à cause de `cacheComponents`.
        <Suspense fallback={null}>
          <PlayerName />
        </Suspense>
      }
    >
      {children}
    </AppShell>
  );
}
