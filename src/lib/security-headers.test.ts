import { afterEach, describe, expect, it, vi } from "vitest";
import { HSTS, SECURITY_HEADERS, publicOrigin, securityHeaders, workerScriptCsp } from "./security-headers";

const directives = (csp: string) => new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));

describe("publicOrigin", () => {
  it.each([
    ["https://cyberlab.example", "https://cyberlab.example"],
    ["https://cyberlab.example/", "https://cyberlab.example"],
    ["https://cyberlab.example:8443/app/", "https://cyberlab.example:8443"],
    ["http://localhost:3000", "http://localhost:3000"],
  ])("%s → %s", (url, origin) => {
    expect(publicOrigin(url)).toBe(origin);
  });

  it.each([undefined, "", "  ", "pas une url", "ftp://cyberlab.example", "javascript:alert(1)"])("%j → null", (url) => {
    expect(publicOrigin(url)).toBeNull();
  });
});

describe("workerScriptCsp", () => {
  it("limite scripts et connexions aux chemins de Next et de Pyodide de l'origine publique", () => {
    const csp = directives(workerScriptCsp("https://cyberlab.example"));
    expect(csp.get("default-src")).toEqual(["'none'"]);
    expect(csp.get("script-src")).toEqual([
      "https://cyberlab.example/_next/static/",
      "https://cyberlab.example/pyodide/",
      "'unsafe-eval'",
      "'wasm-unsafe-eval'",
    ]);
    expect(csp.get("connect-src")).toEqual(["https://cyberlab.example/pyodide/"]);
    expect(csp.get("font-src")).toEqual(["'none'"]);
    expect(csp.get("worker-src")).toEqual(["'none'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'none'"]);
  });

  it("se rabat sur 'self' sans origine publique (développement)", () => {
    const csp = directives(workerScriptCsp(null));
    expect(csp.get("script-src")).toEqual(["'self'", "'unsafe-eval'", "'wasm-unsafe-eval'"]);
    expect(csp.get("connect-src")).toEqual(["'self'"]);
    expect(csp.get("font-src")).toEqual(["'none'"]);
  });
});

describe("HSTS", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("un an, sans includeSubDomains ni preload (les autres sous-domaines ne sont pas à nous)", () => {
    expect(HSTS).toEqual({ key: "Strict-Transport-Security", value: "max-age=31536000" });
  });

  it("ajouté aux en-têtes de sécurité en production seulement", () => {
    expect(securityHeaders("production")).toEqual([...SECURITY_HEADERS, HSTS]);
    expect(securityHeaders("development")).toEqual(SECURITY_HEADERS);
    expect(securityHeaders("test")).toEqual(SECURITY_HEADERS);
    expect(securityHeaders(undefined)).toEqual(SECURITY_HEADERS);
  });

  it("next.config : posé sur toutes les réponses d'un build de production, absent en développement", async () => {
    const { default: config } = await import("../../next.config");
    const all = async () => (await config.headers!()).find((r) => r.source === "/:path*")!.headers;
    vi.stubEnv("NODE_ENV", "production");
    expect(await all()).toContainEqual(HSTS);
    vi.stubEnv("NODE_ENV", "development");
    expect(await all()).not.toContainEqual(HSTS);
  });
});
