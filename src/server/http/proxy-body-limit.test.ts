import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { MAX_RUN_BODY_BYTES } from "../progress";

describe("proxyClientMaxBodySize", () => {
  it("laisse passer intact le plus gros corps accepté (sauvegarde d'une partie), un octet de plus déclenche le 413", () => {
    // Au-delà de la limite, le proxy tronque le corps sans erreur : la route verrait un JSON coupé (400)
    // au lieu d'un corps trop volumineux (413), voire une sauvegarde valable perdue.
    const limit = nextConfig.experimental?.proxyClientMaxBodySize;
    expect(typeof limit).toBe("number");
    expect(limit as number).toBeGreaterThan(MAX_RUN_BODY_BYTES);
    expect(limit as number).toBeLessThanOrEqual(MAX_RUN_BODY_BYTES + 2 * 1024 * 1024);
  });
});
