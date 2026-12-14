import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";
import { config, proxy } from "./proxy";
import { workerScriptCsp } from "./lib/security-headers";

const SESSION = "cyberlab.session_token=abc.def";

function req(path: string, cookie?: string) {
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    headers: cookie ? { cookie } : {},
  });
}

describe("proxy", () => {
  it("redirige une page vers /connexion avec le chemin de retour", () => {
    const res = proxy(req("/missions/initiation?x=1"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/connexion");
    expect(location.searchParams.get("retour")).toBe("/missions/initiation?x=1");
  });

  it("redirige l'accueil sans paramètre retour superflu", () => {
    const res = proxy(req("/"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/connexion");
  });

  it("renvoie 401 JSON pour une route /api sans session", async () => {
    const res = proxy(req("/api/missions/initiation/run"));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "Connexion requise." });
  });

  it.each(["/connexion", "/inscription", "/api/auth/sign-in/email", "/api/auth/get-session", "/api/health"])(
    "laisse passer %s sans session",
    (path) => {
      const res = proxy(req(path));
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).toBe(200);
    },
  );

  it("laisse passer avec un cookie de session et transmet le chemin courant", () => {
    const res = proxy(req("/missions/initiation", SESSION));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-request-x-cyberlab-path")).toBe("/missions/initiation");
  });

  it("ne se laisse pas leurrer par /api/authentique ni /api/healthx", () => {
    expect(proxy(req("/api/authentique")).status).toBe(401);
    expect(proxy(req("/api/healthx")).status).toBe(401);
  });
});

describe("proxy : politique des scripts de workers", () => {
  afterEach(() => vi.unstubAllEnvs());
  const CHUNK = "/_next/static/chunks/abc123.js";

  it("pose la CSP des workers avec l'origine de BETTER_AUTH_URL, lue à l'exécution, sans contrôle de session", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://cyberlab.example/");
    const res = proxy(req(CHUNK));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-security-policy")).toBe(workerScriptCsp("https://cyberlab.example"));
  });

  it("se rabat sur 'self' sans BETTER_AUTH_URL", () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    expect(proxy(req(CHUNK)).headers.get("content-security-policy")).toBe(workerScriptCsp(null));
  });

  it("ne pose pas cette CSP hors des morceaux de scripts", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://cyberlab.example");
    expect(proxy(req("/missions/initiation", SESSION)).headers.get("content-security-policy")).toBeNull();
  });

  it.each([
    [CHUNK, true],
    ["/_next/static/chunks/turbopack-worker.js?v=1", true],
    ["/api/health", true],
    ["/missions/initiation", true],
    ["/_next/static/css/app.css", false],
    ["/_next/static/media/font.woff2", false],
    ["/pyodide/314.0.8/pyodide.asm.wasm", false],
    // Icônes et manifeste : lus par le navigateur sans session (onglet, écran d'accueil, page de connexion).
    ["/manifest.webmanifest", false],
    ["/icon.svg", false],
    ["/apple-icon.png", false],
    ["/icons/icon-192.png", false],
    ["/favicon.ico", false],
  ])("le proxy s'exécute pour %s : %s", (url, expected) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig, url })).toBe(expected);
  });
});
