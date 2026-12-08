import { describe, expect, it } from "vitest";
import { productionWarnings } from "./startup";

describe("productionWarnings", () => {
  it("avertit en production si l'adresse IP des clients n'est pas configurée", () => {
    const warnings = productionWarnings({ NODE_ENV: "production" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/AUTH_IP_HEADERS/);
  });

  it.each([{ AUTH_IP_HEADERS: "x-real-ip" }, { AUTH_TRUSTED_PROXIES: "10.0.0.2" }])("se tait si configuré (%j)", (env) => {
    expect(productionWarnings({ NODE_ENV: "production", ...env })).toEqual([]);
  });

  it("se tait hors production", () => {
    expect(productionWarnings({ NODE_ENV: "development" })).toEqual([]);
  });
});
