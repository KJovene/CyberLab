import Link from "next/link";
import type { Domain } from "@/engine/game/missionTypes";
import { missions } from "@/missions";

const DOMAIN_LABEL: Record<Domain, string> = { bases: "Bases", web: "Web", reseau: "Réseau" };

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:py-16">
      <h1 className="text-3xl font-semibold tracking-tight">CyberLab</h1>
      <p className="mt-2 text-zinc-400">
        Apprends la cybersécurité en pratiquant : des missions guidées dans un terminal simulé, sans rien risquer.
      </p>
      <h2 className="mt-10 mb-3 text-lg font-medium">Missions</h2>
      <ul className="grid gap-3">
        {missions.map((m) => (
          <li key={m.id}>
            <Link
              href={`/missions/${m.id}`}
              className="block rounded-lg border border-zinc-800 bg-zinc-900 p-4 hover:border-zinc-600 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-lg font-medium">{m.title}</span>
                <span className="text-sm text-amber-400" role="img" aria-label={`Difficulté ${m.difficulty} sur 3`}>
                  {"★".repeat(m.difficulty)}
                  {"☆".repeat(3 - m.difficulty)}
                </span>
              </div>
              <span className="mt-1 inline-block rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
                {DOMAIN_LABEL[m.domain]}
              </span>
              <p className="mt-2 text-sm text-zinc-400">{m.summary}</p>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
