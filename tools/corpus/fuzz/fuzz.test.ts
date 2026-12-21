import { describe, expect, it } from "vitest";
import { Random } from "./random";
import { randomRun } from "./runs";

const runs = (seed: number, count: number) => {
  const random = new Random(seed);
  return Array.from({ length: count }, (_, k) => randomRun(random, `partie ${k}`));
};

describe("parties tirées au sort", () => {
  it("la même graine redonne les mêmes parties, une autre en donne d'autres", () => {
    expect(runs(5, 20)).toEqual(runs(5, 20));
    expect(runs(6, 20)).not.toEqual(runs(5, 20));
  });

  it("couvrent les deux mondes, les configurations d'Apache et les actions inconnues", () => {
    const played = runs(1, 200).filter((run) => run !== null);
    expect(played.some((run) => run.trialWorld) && played.some((run) => !run.trialWorld)).toBe(true);
    expect(played.some((run) => run.apacheConfig !== null)).toBe(true);
    expect(played.some((run) => run.steps.some((step) => !["cmd", "hint"].includes(step.action.type)))).toBe(true);
  });
});
