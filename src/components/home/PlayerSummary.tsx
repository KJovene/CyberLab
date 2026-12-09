import type { rankFor } from "@/engine/game/scoring";

type Props = { username: string; totalXp: number; rank: ReturnType<typeof rankFor> };

/** Rang, XP totale et progression vers le rang suivant. */
export function PlayerSummary({ username, totalXp, rank }: Props) {
  const percent = Math.round(rank.progress * 100);
  const remaining = rank.next ? rank.next.minXp - totalXp : 0;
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
        className="mt-3 h-2 overflow-hidden rounded-control bg-encre"
      >
        <div className="h-full bg-sodium" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-2 text-sm text-brume">
        {rank.next ? `Encore ${remaining} XP pour devenir ${rank.next.label}` : "Rang maximal atteint"}
      </p>
    </section>
  );
}
