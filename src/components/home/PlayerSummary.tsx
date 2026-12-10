import type { rankFor } from "@/engine/game/scoring";

const DONE = "Toutes les missions terminées";

type Props = {
  username: string;
  totalXp: number;
  rank: ReturnType<typeof rankFor>;
  /** XP maximale des missions actuelles. */
  maxXp?: number;
  /** Toutes les missions sont terminées. */
  allDone?: boolean;
};

/**
 * Rang, XP totale et progression vers le rang suivant. Toutes les missions terminées et le rang suivant
 * hors de portée des missions actuelles : pas d'objectif impossible, d'autres missions arriveront.
 */
export function PlayerSummary({ username, totalXp, rank, maxXp = Infinity, allDone = false }: Props) {
  const remaining = rank.next ? rank.next.minXp - totalXp : 0;
  const outOfReach = allDone && rank.next !== null && rank.next.minXp > maxXp;
  // Rang suivant hors de portée : pas de progression vers lui, la barre dit que tout est fait.
  const percent = outOfReach ? 100 : Math.round(rank.progress * 100);
  return (
    <section aria-label="Ton profil" className="rounded-panel border border-trait bg-ardoise p-4">
      <p className="text-base text-brume">{username}</p>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-mono text-2xl font-bold text-papier">{rank.current.label}</p>
        <p className="text-base text-papier">{totalXp} XP</p>
      </div>
      <div
        role="progressbar"
        aria-label="Progression vers le rang suivant"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={outOfReach ? DONE : undefined}
        className="mt-3 h-2 overflow-hidden rounded-control bg-encre"
      >
        <div className={`h-full ${outOfReach ? "bg-signal" : "bg-sodium"}`} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-2 text-sm text-brume">
        {!rank.next
          ? "Rang maximal atteint"
          : outOfReach
            ? `${DONE}. D'autres missions arriveront.`
            : `Encore ${remaining} XP pour devenir ${rank.next.label}`}
      </p>
    </section>
  );
}
