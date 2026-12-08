import { describe, expect, it } from "vitest";
import { missions } from "./index";

describe("registre des missions", () => {
  it.each(missions.map((m) => [m.id, m] as const))("%s a un périmètre non vide", (_id, m) => {
    expect(m.scope.length).toBeGreaterThan(0);
    for (const addr of m.scope) expect(addr.trim()).not.toBe("");
  });
});
