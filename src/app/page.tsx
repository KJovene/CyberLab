import type { Domain } from "@/engine/game/missionTypes";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { missions } from "@/missions";

const DOMAIN_LABEL: Record<Domain, string> = { bases: "Bases", web: "Web", reseau: "Réseau" };

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-[720px] px-4 py-10 sm:py-16">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-mono text-[36px] leading-tight font-bold text-papier">CyberLab</h1>
        <SignOutButton />
      </header>
      <p className="mt-3 text-base text-brume">
        Entraîne-toi au test d&apos;intrusion sur des systèmes simulés, avec l&apos;autorisation de leurs propriétaires
        fictifs.
      </p>
      <h2 className="mt-10 mb-3 text-lg font-bold text-papier">Missions</h2>
      <ol className="grid gap-3">
        {missions.map((m) => (
          <li key={m.id}>
            <Panel as="div" title={m.title} headingLevel={3} headingId={`mission-${m.id}-titre`}>
              <p className="text-sm text-brume">Mission {m.order}</p>
              <div className="mt-2 flex items-center gap-3">
                <Badge>{DOMAIN_LABEL[m.domain]}</Badge>
                <span className="text-sm text-sodium" role="img" aria-label={`Difficulté ${m.difficulty} sur 3`}>
                  {"★".repeat(m.difficulty)}
                  {"☆".repeat(3 - m.difficulty)}
                </span>
              </div>
              <p className="mt-3 text-base text-brume">{m.summary}</p>
              <Button
                variant="primary"
                href={`/missions/${m.id}`}
                aria-describedby={`mission-${m.id}-titre`}
                className="mt-4"
              >
                Commencer
              </Button>
            </Panel>
          </li>
        ))}
      </ol>
    </main>
  );
}
