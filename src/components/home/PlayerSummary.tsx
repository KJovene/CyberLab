import type { rankFor } from "@/engine/game/scoring";

const DONE = "Toutes les missions terminées";
const MORE = "D'autres missions arriveront.";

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
 * Rang, XP totale et progression vers le rang suivant. Rang suivant hors de portée des missions actuelles :
 * pas d'objectif impossible, d'autres missions arriveront. Tant qu'il reste des missions, la barre mesure
 * l'XP qu'elles peuvent encore rapporter ; toutes terminées, elle est pleine. Toutes les missions terminées :
 * « Toutes les missions terminées. D'autres missions arriveront. », que le rang suivant soit à portée ou non.
 */
export function PlayerSummary({ username, totalXp, rank, maxXp = Infinity, allDone = false }: Props) {
  const remaining = rank.next ? rank.next.minXp - totalXp : 0;
  const outOfReach = rank.next !== null && rank.next.minXp > maxXp;
  const toEarn = Math.max(maxXp - totalXp, 0);
  // Toutes les missions terminées : la barre dit que tout est fait.
  const full = outOfReach && allDone;
  // Sinon, du seuil du rang actuel à l'XP maximale des missions actuelles.
  const span = maxXp - rank.current.minXp;
  const percent = full
    ? 100
    : outOfReach
      ? span > 0
        ? Math.round(((totalXp - rank.current.minXp) / span) * 100)
        : 100
      : Math.round(rank.progress * 100);
  const toEarnText = `Encore ${toEarn} XP à gagner dans les missions actuelles`;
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
        aria-valuetext={full ? DONE : outOfReach ? toEarnText : undefined}
        className="mt-3 h-2 overflow-hidden rounded-control bg-encre"
      >
        <div className={`h-full ${full ? "bg-signal" : "bg-sodium"}`} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-2 text-sm text-brume">
        {!rank.next
          ? "Rang maximal atteint"
          : outOfReach
            ? `${full ? DONE : toEarnText}. ${MORE}`
            : `Encore ${remaining} XP pour devenir ${rank.next.label}`}
      </p>
      {/* Toutes terminées alors que la ligne ci-dessus parle du rang : le message est donné quand même (l'accueil
          n'a plus la grille des missions pour le montrer). */}
      {allDone && !full ? <p className="mt-1 text-sm text-signal">{`${DONE}. ${MORE}`}</p> : null}
    </section>
  );
}
