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

/** Progression acquise sur une mission (toutes parties réussies confondues), telle que le serveur l'enregistre. */
export type MissionProgress = {
  /** XP de la meilleure partie capturée (`runBaseXp`). */
  bestBaseXp: number;
  /** Chemins vers le flag trouvés (ids, éventuellement retirés depuis de la mission). */
  pathsFound: readonly string[];
  fixValidated: boolean;
  fixRevealedBeforeValidation: boolean;
  hardeningCount: number;
};

/** Partie capturée : ce qui compte pour la progression. */
export type CapturedRun = {
  hintsUsed: number;
  paths: readonly string[];
  fix: { validated: boolean; revealed: boolean; revealedBeforeValidation: boolean; hardening: number };
};

/** Ce qu'une mission définit pour le calcul de l'XP. */
export type ScoredMission = {
  xp: number;
  paths: readonly { id: string }[];
  correction?: { hardening: readonly unknown[] };
};

/**
 * Progression après une partie capturée : meilleure partie, union des chemins ; une correction validée
 * l'est pour toujours, une validation sans référence vue remplace une validation avec, les renforcements
 * gardent le meilleur nombre. Utilisé par le serveur (enregistrement) et par le débrief (affichage).
 */
export function mergeCapturedRun(base: number, prev: MissionProgress | null, run: CapturedRun): MissionProgress {
  const before: MissionProgress = prev ?? {
    bestBaseXp: 0,
    pathsFound: [],
    fixValidated: false,
    fixRevealedBeforeValidation: false,
    hardeningCount: 0,
  };
  const merged = {
    bestBaseXp: Math.max(before.bestBaseXp, runBaseXp(base, run.hintsUsed)),
    pathsFound: [...new Set([...before.pathsFound, ...run.paths])],
  };
  if (!run.fix.validated) {
    return {
      ...merged,
      fixValidated: before.fixValidated,
      fixRevealedBeforeValidation: before.fixRevealedBeforeValidation,
      hardeningCount: before.hardeningCount,
    };
  }
  return {
    ...merged,
    fixValidated: true,
    fixRevealedBeforeValidation: before.fixValidated
      ? before.fixRevealedBeforeValidation && run.fix.revealedBeforeValidation
      : run.fix.revealedBeforeValidation,
    hardeningCount: Math.max(before.hardeningCount, run.fix.hardening),
  };
}

/**
 * XP acquise sur une mission ; seuls les chemins encore définis par la mission comptent, et les
 * renforcements sont bornés au nombre que la mission définit.
 */
export function progressXp(def: ScoredMission, p: MissionProgress | null | undefined): number {
  if (!p) return 0;
  const known = new Set(def.paths.map((x) => x.id));
  return missionXp({
    base: def.xp,
    bestBaseXp: p.bestBaseXp,
    pathsFound: p.pathsFound.filter((id) => known.has(id)).length,
    fixValidated: p.fixValidated,
    fixRevealedBeforeValidation: p.fixRevealedBeforeValidation,
    hardeningCount: Math.min(p.hardeningCount, def.correction?.hardening.length ?? 0),
  });
}

/**
 * XP qu'ajouterait une correction validée dans cette partie, avec tous les renforcements (bonus divisé
 * par deux si le correctif de référence y a déjà été affiché) ; 0 si tout est déjà acquis.
 */
export function fixXpAvailable(def: ScoredMission, prev: MissionProgress | null, run: CapturedRun): number {
  if (!def.correction) return 0;
  const now = progressXp(def, mergeCapturedRun(def.xp, prev, run));
  const best = mergeCapturedRun(def.xp, prev, {
    ...run,
    fix: {
      validated: true,
      revealed: run.fix.revealed,
      revealedBeforeValidation: run.fix.validated ? run.fix.revealedBeforeValidation : run.fix.revealed,
      hardening: def.correction.hardening.length,
    },
  });
  return Math.max(0, progressXp(def, best) - now);
}

/** XP maximale d'une mission : partie sans indice, tous les chemins, correction et renforcements. */
export function maxMissionXp(def: ScoredMission): number {
  return progressXp(def, {
    bestBaseXp: def.xp,
    pathsFound: def.paths.map((p) => p.id),
    fixValidated: def.correction !== undefined,
    fixRevealedBeforeValidation: false,
    hardeningCount: def.correction?.hardening.length ?? 0,
  });
}
