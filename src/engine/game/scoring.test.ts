import { describe, expect, it } from "vitest";
import { fixBonusXp, isUnlocked, missionXp, rankFor, runBaseXp } from "./scoring";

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
});
