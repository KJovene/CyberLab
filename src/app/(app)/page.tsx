import { connection } from "next/server";
import { Suspense } from "react";
import { ParcoursList } from "@/components/home/ParcoursList";
import { PlayerSummary } from "@/components/home/PlayerSummary";
import { ResumeList } from "@/components/home/ResumeList";
import { MenuButton } from "@/components/shell/MenuButton";
import { Logo } from "@/components/ui/Logo";
import { getDb } from "@/server/db/client";
import { getDashboard } from "@/server/progress";
import { requireUser } from "@/server/session";

/** Partie dynamique (session, progression) : sous `<Suspense>` à cause de `cacheComponents`. */
async function Dashboard() {
  // Pilote SQLite synchrone : ne jamais l'ouvrir pendant le prérendu.
  await connection();
  const user = await requireUser("/");
  const dashboard = await getDashboard(getDb(), user.id);

  return (
    <>
      <div className="mt-6 max-w-3xl">
        <PlayerSummary
          username={user.username}
          totalXp={dashboard.totalXp}
          rank={dashboard.rank}
          maxXp={dashboard.maxXp}
          allDone={dashboard.missions.every((m) => m.state === "terminee")}
        />
      </div>
      {/* La grille complète des missions vit sur /missions ; ici, la reprise et les parcours. */}
      <ResumeList missions={dashboard.missions} />
      <ParcoursList missions={dashboard.missions} />
    </>
  );
}

export default function Home() {
  return (
    // Pleine largeur à droite de la barre latérale ; le texte courant garde des lignes lisibles (≤ 80 car.).
    <main className="w-full px-4 pt-3 pb-10 sm:px-6 md:pt-10 lg:px-10 lg:pb-16">
      <header className="flex items-center gap-2">
        <MenuButton className="-ml-2" />
        <h1>
          <Logo size="lg" />
        </h1>
      </header>
      <p className="mt-3 max-w-[80ch] text-base text-brume">
        Entraîne-toi sur des systèmes simulés : tests d&apos;intrusion, avec l&apos;autorisation de leurs propriétaires
        fictifs, et administration Linux au terminal.
      </p>
      <Suspense fallback={null}>
        <Dashboard />
      </Suspense>
    </main>
  );
}
