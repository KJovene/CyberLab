import { describe, expect, it } from "vitest";
import { makeTestWorld } from "../testing/fixtures";
import { latencyMs, parsePortSpec, resolveHost } from "./network";

describe("resolveHost", () => {
  const w = makeTestWorld();
  it("par IP", () => expect(resolveHost(w, "10.10.0.10")?.hostname).toBe("web01.test.local"));
  it("par nom", () => expect(resolveHost(w, "web01.test.local")?.ip).toBe("10.10.0.10"));
  it("l'attaquant est résolu", () => expect(resolveHost(w, "kali")).toBe(w.attacker));
  it("inconnu", () => {
    expect(resolveHost(w, "10.10.0.99")).toBeUndefined();
    expect(resolveHost(w, "inconnu")).toBeUndefined();
  });
});

describe("latencyMs", () => {
  it("déterministe et borné", () => {
    for (let i = 0; i < 256; i++) {
      const ip = `10.10.0.${i}`;
      const l = latencyMs(ip);
      expect(l).toBeGreaterThanOrEqual(0.2);
      expect(l).toBeLessThanOrEqual(1.5);
      expect(latencyMs(ip)).toBe(l);
    }
  });
});

describe("parsePortSpec", () => {
  it("formes valides", () => {
    expect(parsePortSpec("22")).toEqual([22]);
    expect(parsePortSpec("80,22")).toEqual([22, 80]);
    expect(parsePortSpec("20-25")).toEqual([20, 21, 22, 23, 24, 25]);
    expect(parsePortSpec("-")).toHaveLength(65535);
  });
  it("formes invalides", () => {
    for (const s of ["", "abc", "0", "65536", "25-20", "22,,80", "22-x"]) expect(parsePortSpec(s)).toBeNull();
  });
});
