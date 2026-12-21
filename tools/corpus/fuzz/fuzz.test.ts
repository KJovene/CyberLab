import { describe, expect, it } from "vitest";
import { Random } from "./random";
import { randomRun, type ExtraKind } from "./runs";

const runs = (seed: number, count: number, extra: ExtraKind[] = []) => {
  const random = new Random(seed);
  return Array.from({ length: count }, (_, k) => randomRun(random, `partie ${k}`, extra));
};

describe("parties tirées au sort", () => {
  it("la même graine redonne les mêmes parties, une autre en donne d'autres", () => {
    expect(runs(5, 20)).toEqual(runs(5, 20));
    expect(runs(6, 20)).not.toEqual(runs(5, 20));
  });

  it("couvrent les deux mondes, les configurations d'Apache et les actions inconnues", () => {
    const played = runs(1, 200).flatMap((run) => (run !== null && "trialWorld" in run ? [run] : []));
    expect(played.some((run) => run.trialWorld) && played.some((run) => !run.trialWorld)).toBe(true);
    expect(played.some((run) => run.apacheConfig !== null)).toBe(true);
    expect(played.some((run) => run.steps.some((step) => !["cmd", "hint"].includes(step.action.type)))).toBe(true);
  });

  it("monde de l'étape 2 et opérations de fichiers : seulement sur demande, car le moteur Rust doit savoir les lire", () => {
    expect(runs(2, 200).filter((run) => run !== null && "kind" in run)).toEqual([]);
    const asked = runs(2, 200, ["essai", "fichiers"]).flatMap((run) => (run !== null && "kind" in run ? [run] : []));
    const steps = asked.flatMap((run) => (run.kind === "essai" ? run.steps : []));
    expect(asked.filter((run) => run.kind === "fichiers").length).toBeGreaterThan(20);
    expect(new Set(steps.map((step) => step.action.type))).toEqual(new Set(["cmd", "file-write", "interrupt", "recharge", "hint"]));
    const events = new Set(steps.flatMap((step) => step.events.map((event) => event.type)));
    for (const type of ["user_switched", "process_killed", "process_respawned", "script_run", "file_created"]) expect(events, type).toContain(type);
  });

  it("aucune erreur interne du moteur TypeScript", () => {
    expect(JSON.stringify(runs(4, 400, ["essai"]))).not.toContain("erreur interne");
  });
});
