import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Catalogue } from "@/components/catalogue/Catalogue";
import { MenuButton } from "@/components/shell/MenuButton";
import { getDb } from "@/server/db/client";
import { getDashboard } from "@/server/progress";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Missions · CyberLab" };

const DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/**
 * Partie dynamique (session, progression) : sous `<Suspense>` à cause de `cacheComponents`. Rendue à la
 * requête : le catalogue (client) lit la recherche et les filtres de l'adresse dès le rendu serveur.
 */
async function MissionCatalogue() {
  // Pilote SQLite synchrone : ne jamais l'ouvrir pendant le prérendu.
  await connection();
  const user = await requireUser("/missions");
  const dashboard = await getDashboard(getDb(), user.id);
  const completedOn = Object.fromEntries(
    dashboard.missions.flatMap((m) => (m.completedAt ? [[m.id, DATE_FORMAT.format(new Date(m.completedAt))]] : [])),
  );
  return <Catalogue missions={dashboard.missions} completedOn={completedOn} />;
}

export default function MissionsPage() {
  return (
    // Même gabarit que l'accueil : pleine largeur à droite de la barre latérale, menu sur téléphone.
    <main className="w-full px-4 pt-3 pb-10 sm:px-6 md:pt-10 lg:px-10 lg:pb-16">
      <header className="flex items-center gap-2">
        <MenuButton className="-ml-2" />
        <h1 className="font-mono text-[36px] leading-tight font-bold text-papier">Missions</h1>
      </header>
      <p className="mt-3 max-w-[80ch] text-base text-brume">
        Cherche une mission par mot, outil ou notion, ou filtre-les par thématique, niveau et format. Toutes sont
        ouvertes : commence où tu veux.
      </p>
      <Suspense fallback={<p className="mt-6 text-base text-brume">Chargement des missions…</p>}>
        <MissionCatalogue />
      </Suspense>
    </main>
  );
}
