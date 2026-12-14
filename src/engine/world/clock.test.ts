import { describe, expect, it } from "vitest";
import { CLOCK_STEP_MS, SimClock } from "./clock";

const START = new Date("2026-12-08T13:32:00Z");

describe("SimClock", () => {
  it("part de la date de début, avance d'un pas fixe à chaque tick", () => {
    const clock = new SimClock(START);
    expect(CLOCK_STEP_MS).toBe(1000);
    expect(clock.now().toISOString()).toBe("2026-12-08T13:32:00.000Z");
    clock.tick();
    expect(clock.now().toISOString()).toBe("2026-12-08T13:32:01.000Z");
    clock.tick();
    clock.tick();
    expect(clock.now().toISOString()).toBe("2026-12-08T13:32:03.000Z");
  });

  it("rewind : revient à un nombre de pas depuis le début", () => {
    const clock = new SimClock(START);
    clock.tick();
    clock.tick();
    clock.rewind(1);
    expect(clock.now().toISOString()).toBe("2026-12-08T13:32:01.000Z");
    clock.rewind(0);
    expect(clock.now()).toEqual(START);
  });

  it("ne dépend que de la date de début : ni de l'heure réelle, ni de l'objet Date passé", () => {
    const start = new Date(START);
    const clock = new SimClock(start);
    start.setUTCFullYear(1999);
    clock.now().setUTCFullYear(1999);
    expect(clock.now()).toEqual(START);
  });
});
