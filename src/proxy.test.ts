import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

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

  it.each(["/connexion", "/inscription", "/api/auth/sign-in/email", "/api/auth/get-session"])(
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

  it("ne se laisse pas leurrer par /api/authentique", () => {
    expect(proxy(req("/api/authentique")).status).toBe(401);
  });
});
