import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { PYODIDE_PATH } from "./runtime/pyodide-path";

const headersOf = async (path: string) =>
  (await unstable_getResponseFromNextConfig({ url: `http://localhost:3000${path}`, nextConfig })).headers;

describe("sortie de next.config", () => {
  it("produit un serveur standalone (copié tel quel par le Dockerfile)", () => {
    expect(nextConfig.output).toBe("standalone");
  });
});

describe("en-têtes de next.config", () => {
  it.each(["/", "/missions/initiation", "/api/health", "/connexion"])("protège %s", async (path) => {
    const h = await headersOf(path);
    expect(h.get("x-content-type-options")).toBe("nosniff");
    expect(h.get("referrer-policy")).toBe("same-origin");
    expect(h.get("x-frame-options")).toBe("DENY");
    expect(h.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(h.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(h.get("cross-origin-embedder-policy")).toBe("require-corp");
  });

  it("donne aux scripts de workers une politique de repli ('self'), remplacée par le proxy", async () => {
    const h = await headersOf("/_next/static/chunks/abc123.js");
    const csp = h.get("content-security-policy")!;
    expect(csp).toContain("script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'");
    expect(csp).toContain("font-src 'none'");
    expect(h.get("x-content-type-options")).toBe("nosniff");
  });

  it("met Pyodide en cache pour un an, sous son chemin versionné seulement", async () => {
    expect((await headersOf(`${PYODIDE_PATH}pyodide.asm.wasm`)).get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect((await headersOf("/pyodide/pyodide.mjs")).get("cache-control")).toBeNull();
  });
});
