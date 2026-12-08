import { describe, expect, it } from "vitest";
import { isUnlocked, missionXp, rankFor, runBaseXp } from "./scoring";

describe("scoring", () => {
  it("runBaseXp : -10 % par indice, plancher 50 %", () => {
    expect(runBaseXp(100, 0)).toBe(100);
    expect(runBaseXp(100, 3)).toBe(70);
    expect(runBaseXp(100, 9)).toBe(50);
  });

  it("missionXp : bonus de 25 % par chemin supplémentaire", () => {
    expect(missionXp({ base: 100, bestBaseXp: 70, pathsFound: 3, fixValidated: false })).toBe(120);
    expect(missionXp({ base: 100, bestBaseXp: 70, pathsFound: 0, fixValidated: false })).toBe(70);
    expect(missionXp({ base: 100, bestBaseXp: 70, pathsFound: 1, fixValidated: false })).toBe(70);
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
