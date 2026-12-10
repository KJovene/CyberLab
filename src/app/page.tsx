import { connection } from "next/server";
import { Suspense } from "react";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { MissionCard } from "@/components/home/MissionCard";
import { PlayerSummary } from "@/components/home/PlayerSummary";
import { Button } from "@/components/ui/Button";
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
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-mono text-[36px] leading-tight font-bold text-papier">CyberLab</h1>
        <nav aria-label="Navigation" className="flex flex-wrap items-center gap-2">
          <Button href="/atelier" variant="secondary">
            Atelier
          </Button>
          <SignOutButton />
        </nav>
      </header>
      <p className="mt-3 text-base text-brume">
        Entraîne-toi au test d&apos;intrusion sur des systèmes simulés, avec l&apos;autorisation de leurs propriétaires
        fictifs.
      </p>
      <div className="mt-6">
        <PlayerSummary
          username={user.username}
          totalXp={dashboard.totalXp}
          rank={dashboard.rank}
          maxXp={dashboard.maxXp}
          allDone={dashboard.missions.every((m) => m.state === "terminee")}
        />
      </div>
      <h2 className="mt-10 mb-3 text-lg font-bold text-papier">Missions</h2>
      <ol className="grid gap-3">
        {dashboard.missions.map((m) => (
          <li key={m.id}>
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
    <main className="mx-auto w-full max-w-[720px] px-4 py-10 sm:py-16">
      <Suspense fallback={<h1 className="font-mono text-[36px] leading-tight font-bold text-papier">CyberLab</h1>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}
