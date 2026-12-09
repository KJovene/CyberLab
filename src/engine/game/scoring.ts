export type RankId = "recrue" | "apprenti" | "analyste" | "pentesteur" | "expert";
export interface Rank {
  id: RankId;
  label: string;
  minXp: number;
}

export const RANKS: readonly Rank[] = [
  { id: "recrue", label: "Recrue", minXp: 0 },
  { id: "apprenti", label: "Apprenti", minXp: 150 },
  { id: "analyste", label: "Analyste", minXp: 400 },
  { id: "pentesteur", label: "Pentesteur", minXp: 800 },
  { id: "expert", label: "Expert", minXp: 1500 },
];

/** XP d'une partie capturée : −10 % par indice, plancher à 50 %. */
export function runBaseXp(base: number, hintsUsed: number): number {
  return Math.round(base * Math.max(0.5, 1 - 0.1 * hintsUsed));
}

/**
 * XP d'une mission : meilleure partie + 25 % de la base par chemin supplémentaire ; correction validée :
 * + 50 % de la base (25 % si le correctif de référence a été affiché avant la validation) et + 10 % de la
 * base par renforcement validé (meilleur nombre). Sans correction validée, aucun renforcement ne compte.
 */
export function missionXp(input: {
  base: number;
  bestBaseXp: number;
  pathsFound: number;
  fixValidated: boolean;
  fixRevealedBeforeValidation: boolean;
  hardeningCount: number;
}): number {
  const extraPaths = Math.max(0, input.pathsFound - 1);
  let xp = input.bestBaseXp + extraPaths * Math.round(0.25 * input.base);
  if (input.fixValidated) {
    xp += fixBonusXp(input.base, { revealedBeforeValidation: input.fixRevealedBeforeValidation, hardeningCount: input.hardeningCount }).total;
  }
  return xp;
}

/**
 * XP d'une correction validée : 50 % de la base (25 % si le correctif de référence a été affiché avant la
 * validation) et 10 % de la base par renforcement validé.
 */
export function fixBonusXp(
  base: number,
  fix: { revealedBeforeValidation: boolean; hardeningCount: number },
): { correction: number; hardening: number; total: number } {
  const correction = Math.round((fix.revealedBeforeValidation ? 0.25 : 0.5) * base);
  const hardening = Math.max(0, fix.hardeningCount) * Math.round(0.1 * base);
  return { correction, hardening, total: correction + hardening };
}

export function rankFor(totalXp: number): { current: Rank; next: Rank | null; progress: number } {
  let idx = 0;
  RANKS.forEach((r, i) => {
    if (totalXp >= r.minXp) idx = i;
  });
  const current = RANKS[idx];
  const next = RANKS[idx + 1] ?? null;
  const progress = next ? (totalXp - current.minXp) / (next.minXp - current.minXp) : 1;
  return { current, next, progress };
}

export function isUnlocked(def: { requires?: string[] }, completedIds: ReadonlySet<string>): boolean {
  return (def.requires ?? []).every((id) => completedIds.has(id));
}
