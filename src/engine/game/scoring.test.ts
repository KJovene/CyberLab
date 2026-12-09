import { describe, expect, it } from "vitest";
import {
  fixBonusXp,
  fixXpAvailable,
  isUnlocked,
  maxMissionXp,
  mergeCapturedRun,
  missionXp,
  progressXp,
  rankFor,
  runBaseXp,
  type MissionProgress,
} from "./scoring";

describe("scoring", () => {
  it("runBaseXp : -10 % par indice, plancher 50 %", () => {
    expect(runBaseXp(100, 0)).toBe(100);
    expect(runBaseXp(100, 3)).toBe(70);
    expect(runBaseXp(100, 9)).toBe(50);
  });

  const noFix = { fixValidated: false, fixRevealedBeforeValidation: false, hardeningCount: 0 };

  it("missionXp : bonus de 25 % par chemin supplémentaire", () => {
    expect(missionXp({ base: 100, bestBaseXp: 70, pathsFound: 3, ...noFix })).toBe(120);
    expect(missionXp({ base: 100, bestBaseXp: 70, pathsFound: 0, ...noFix })).toBe(70);
    expect(missionXp({ base: 100, bestBaseXp: 70, pathsFound: 1, ...noFix })).toBe(70);
  });

  it("missionXp : correction validée +50 % (divisé par deux si la référence a été vue avant), +10 % par renforcement", () => {
    const xp = (over: Partial<typeof noFix>) => missionXp({ base: 100, bestBaseXp: 100, pathsFound: 1, ...noFix, ...over });
    expect(xp({ fixValidated: true })).toBe(150);
    expect(xp({ fixValidated: true, fixRevealedBeforeValidation: true })).toBe(125);
    expect(xp({ fixValidated: true, hardeningCount: 2 })).toBe(170);
    expect(xp({ fixValidated: true, fixRevealedBeforeValidation: true, hardeningCount: 1 })).toBe(135);
    // Sans correction validée : ni bonus ni renforcement.
    expect(xp({ hardeningCount: 2 })).toBe(100);
    expect(xp({ fixRevealedBeforeValidation: true })).toBe(100);
    // Arrondis : base 150 → 75 / 38 (37,5 arrondi), renforcement 15.
    expect(missionXp({ base: 150, bestBaseXp: 150, pathsFound: 1, fixValidated: true, fixRevealedBeforeValidation: true, hardeningCount: 1 })).toBe(150 + 38 + 15);
  });

  it("fixBonusXp : XP de la correction d'une partie (affichée au joueur), cohérente avec missionXp", () => {
    expect(fixBonusXp(100, { revealedBeforeValidation: false, hardeningCount: 0 })).toEqual({ correction: 50, hardening: 0, total: 50 });
    expect(fixBonusXp(100, { revealedBeforeValidation: true, hardeningCount: 2 })).toEqual({ correction: 25, hardening: 20, total: 45 });
    expect(fixBonusXp(150, { revealedBeforeValidation: true, hardeningCount: 1 })).toEqual({ correction: 38, hardening: 15, total: 53 });
    const fix = { revealedBeforeValidation: true, hardeningCount: 1 };
    const without = missionXp({ base: 150, bestBaseXp: 150, pathsFound: 1, fixValidated: false, fixRevealedBeforeValidation: true, hardeningCount: 1 });
    const withFix = missionXp({ base: 150, bestBaseXp: 150, pathsFound: 1, fixValidated: true, fixRevealedBeforeValidation: true, hardeningCount: 1 });
    expect(withFix - without).toBe(fixBonusXp(150, fix).total);
  });

  it("rankFor", () => {
    const r0 = rankFor(0);
    expect(r0.current.label).toBe("Recrue");
    expect(r0.next?.label).toBe("Apprenti");
    expect(r0.progress).toBe(0);
    expect(rankFor(149).current.label).toBe("Recrue");
    expect(rankFor(150).current.label).toBe("Apprenti");
    const top = rankFor(1500);
    expect(top.current.label).toBe("Expert");
    expect(top.next).toBeNull();
    expect(top.progress).toBe(1);
    expect(rankFor(275).progress).toBe(0.5);
  });

  it("isUnlocked", () => {
    expect(isUnlocked({}, new Set())).toBe(true);
    expect(isUnlocked({ requires: ["initiation"] }, new Set())).toBe(false);
    expect(isUnlocked({ requires: ["initiation"] }, new Set(["initiation"]))).toBe(true);
  });

  // Mission de 100 XP : deux chemins, deux renforcements.
  const def = { xp: 100, paths: [{ id: "a" }, { id: "b" }], correction: { hardening: [{}, {}] } };
  const noFixRun = { validated: false, revealed: false, revealedBeforeValidation: false, hardening: 0 };

  it("mergeCapturedRun : meilleure partie, union des chemins, correction retenue (comme le serveur)", () => {
    const first = mergeCapturedRun(100, null, { hintsUsed: 2, paths: ["a"], fix: noFixRun });
    expect(first).toEqual({ bestBaseXp: 80, pathsFound: ["a"], fixValidated: false, fixRevealedBeforeValidation: false, hardeningCount: 0 });
    // Partie moins bonne : la meilleure reste ; nouveau chemin ajouté ; correction validée avec la référence vue.
    const second = mergeCapturedRun(100, first, {
      hintsUsed: 5,
      paths: ["b", "a"],
      fix: { validated: true, revealed: true, revealedBeforeValidation: true, hardening: 1 },
    });
    expect(second).toEqual({ bestBaseXp: 80, pathsFound: ["a", "b"], fixValidated: true, fixRevealedBeforeValidation: true, hardeningCount: 1 });
    // Validation sans référence vue : remplace celle avec ; renforcements : meilleur nombre.
    const third = mergeCapturedRun(100, second, {
      hintsUsed: 0,
      paths: [],
      fix: { validated: true, revealed: false, revealedBeforeValidation: false, hardening: 0 },
    });
    expect(third).toEqual({ bestBaseXp: 100, pathsFound: ["a", "b"], fixValidated: true, fixRevealedBeforeValidation: false, hardeningCount: 1 });
    // Correction non validée dans cette partie : l'acquis est gardé tel quel.
    expect(mergeCapturedRun(100, third, { hintsUsed: 0, paths: [], fix: noFixRun })).toEqual(third);
  });

  it("progressXp : chemins encore définis seulement, renforcements bornés, rien sans progression", () => {
    expect(progressXp(def, null)).toBe(0);
    const p: MissionProgress = { bestBaseXp: 90, pathsFound: ["a", "retire", "b"], fixValidated: true, fixRevealedBeforeValidation: false, hardeningCount: 5 };
    // 90 + 25 (second chemin) + 50 (correction) + 2 × 10 (renforcements bornés à 2).
    expect(progressXp(def, p)).toBe(185);
    expect(progressXp({ ...def, correction: undefined }, { ...p, fixValidated: false })).toBe(115);
  });

  it("fixXpAvailable : XP qu'une correction validée ajouterait (renforcements compris)", () => {
    const captured = { hintsUsed: 0, paths: ["a"], fix: noFixRun };
    expect(fixXpAvailable(def, null, captured)).toBe(70);
    // Référence affichée dans cette partie : bonus de correction divisé par deux.
    expect(fixXpAvailable(def, null, { ...captured, fix: { ...noFixRun, revealed: true } })).toBe(45);
    // Déjà corrigée avant (sans référence, un renforcement) : il ne reste que le second renforcement.
    const before: MissionProgress = { bestBaseXp: 100, pathsFound: ["a"], fixValidated: true, fixRevealedBeforeValidation: false, hardeningCount: 1 };
    expect(fixXpAvailable(def, before, captured)).toBe(10);
    expect(fixXpAvailable(def, { ...before, hardeningCount: 2 }, captured)).toBe(0);
    expect(fixXpAvailable({ ...def, correction: undefined }, null, captured)).toBe(0);
  });

  it("maxMissionXp : tous les chemins, sans indice, correction et renforcements", () => {
    expect(maxMissionXp(def)).toBe(100 + 25 + 50 + 20);
    expect(maxMissionXp({ ...def, correction: undefined })).toBe(125);
  });
});
