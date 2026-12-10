import { connection } from "next/server";
import { Suspense } from "react";
import { MissionCard } from "@/components/home/MissionCard";
import { PlayerSummary } from "@/components/home/PlayerSummary";
import { MenuButton } from "@/components/shell/MenuButton";
import { Logo } from "@/components/ui/Logo";
import { missions } from "@/missions";
import { getDb } from "@/server/db/client";
import { getDashboard } from "@/server/progress";
import { requireUser } from "@/server/session";

const DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** Partie dynamique (session, progression) : sous `<Suspense>` à cause de `cacheComponents`. */
async function Dashboard() {
  // Pilote SQLite synchrone : ne jamais l'ouvrir pendant le prérendu.
  await connection();
  const user = await requireUser("/");
  const dashboard = await getDashboard(getDb(), user.id);
  const titles = new Map(missions.map((m) => [m.id, m.title]));
  const requires = new Map(missions.map((m) => [m.id, m.requires ?? []]));
  const done = new Set(dashboard.missions.filter((m) => m.state === "terminee").map((m) => m.id));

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
      <h2 className="mt-10 mb-3 text-lg font-bold text-papier">Missions</h2>
      {/* Grille : autant de colonnes d'au moins 22 rem que la largeur le permet (une seule sur téléphone). */}
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-4">
        {dashboard.missions.map((m) => (
          <li key={m.id} className="grid">
            <MissionCard
              mission={m}
              lockedBy={(requires.get(m.id) ?? []).filter((id) => !done.has(id)).map((id) => titles.get(id) ?? id)}
              completedOn={m.completedAt ? DATE_FORMAT.format(new Date(m.completedAt)) : null}
            />
          </li>
        ))}
      </ol>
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
        Entraîne-toi au test d&apos;intrusion sur des systèmes simulés, avec l&apos;autorisation de leurs propriétaires
        fictifs.
      </p>
      <Suspense fallback={null}>
        <Dashboard />
      </Suspense>
    </main>
  );
}
