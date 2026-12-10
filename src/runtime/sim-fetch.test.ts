import { describe, expect, it, vi } from "vitest";
import { EventLog } from "@/engine/events/eventLog";
import { performNetCall } from "@/engine/net/netCalls";
import { createInitiationWorld } from "@/missions/00-initiation/world";
import type { NetCall, NetResult } from "./protocol";
import { createSimulatedFetch, OFFLINE_MESSAGE } from "./sim-fetch";

function mission() {
  const world = createInitiationWorld(() => new Date("2026-01-01T00:00:00Z"));
  const events = new EventLog();
  const calls: NetCall[] = [];
  const fetch = createSimulatedFetch(async (call) => {
    calls.push(call);
    return performNetCall(world, events, call);
  });
  return { fetch, events, calls };
}

describe("fetch simulé (JS)", () => {
  it("GET : statut, en-têtes, texte ; requête envoyée comme par un navigateur", async () => {
    const { fetch, events, calls } = mission();
    const r = await fetch("http://10.10.0.10/");
    expect(r.status).toBe(200);
    expect(r.ok).toBe(true);
    expect(r.statusText).toBe("OK");
    expect(r.headers.get("Server")).toBe("Apache/2.4.52 (Ubuntu)");
    expect(r.headers.get("x-absent")).toBeNull();
    expect(await r.text()).toContain("webadmin");
    await expect(r.text()).rejects.toThrow(TypeError);
    expect(calls[0]).toMatchObject({ kind: "http", host: "10.10.0.10", port: 80, method: "GET", path: "/", body: "" });
    expect(calls[0].kind === "http" && calls[0].headers.Host).toBe("10.10.0.10");
    expect(events.all()).toContainEqual({ type: "http_request", host: "10.10.0.10", port: 80, method: "GET", path: "/", status: 200 });
  });

  it("POST d'un formulaire (URLSearchParams) → flag", async () => {
    const { fetch, events } = mission();
    const r = await fetch("http://10.10.0.10/login", {
      method: "POST",
      body: new URLSearchParams({ user: "webadmin", pass: "Pixel2024!" }),
    });
    expect(await r.text()).toContain("CYBERLAB{premier_contact_reussi}");
    expect(events.all()).toContainEqual({ type: "login_success", host: "10.10.0.10", service: "http", user: "webadmin" });
  });

  it("en-têtes du script (objet, paires) et json()", async () => {
    const request = vi.fn(
      async (): Promise<NetResult> => ({ ok: true, status: 200, headers: { "Content-Type": "application/json" }, body: '{"a":1}' }),
    );
    const fetch = createSimulatedFetch(request);
    const r = await fetch("http://h:8080/api?x=1", { headers: [["X-Test", "1"]], method: "post", body: "{}" });
    expect(await r.json()).toEqual({ a: 1 });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "h",
        port: 8080,
        method: "POST",
        path: "/api?x=1",
        headers: expect.objectContaining({ Host: "h:8080", "X-Test": "1", "Content-Length": "2" }),
        body: "{}",
      }),
    );
  });

  it("suit les redirections (POST → GET sur 302), sauf redirect: \"manual\"", async () => {
    const results: NetResult[] = [
      { ok: true, status: 302, headers: { Location: "/fin" }, body: "" },
      { ok: true, status: 200, headers: {}, body: "arrivé" },
    ];
    const seen: NetCall[] = [];
    const fetch = createSimulatedFetch(async (call) => {
      seen.push(call);
      return results[seen.length - 1];
    });
    const r = await fetch("http://h/debut", { method: "POST", body: "a=1" });
    expect(r.redirected).toBe(true);
    expect(r.url).toBe("http://h/fin");
    expect(await r.text()).toBe("arrivé");
    expect(seen[1]).toMatchObject({ method: "GET", path: "/fin", body: "" });

    seen.length = 0;
    const manual = await fetch("http://h/debut", { redirect: "manual" });
    expect(manual.status).toBe(302);
    expect(seen).toHaveLength(1);
  });

  it("erreurs : refusé, hôte inconnu, HTTPS, URL relative, service non HTTP", async () => {
    const { fetch } = mission();
    await expect(fetch("http://10.10.0.10:8080/")).rejects.toThrow("fetch failed: connect ECONNREFUSED 10.10.0.10:8080");
    await expect(fetch("http://inconnu.local/")).rejects.toThrow("getaddrinfo ENOTFOUND inconnu.local");
    await expect(fetch("http://10.10.0.99/")).rejects.toThrow("EHOSTUNREACH");
    await expect(fetch("https://10.10.0.10/")).rejects.toThrow("HTTPS non simulé");
    await expect(fetch("/api/files")).rejects.toThrow("Failed to parse URL from /api/files");
    await expect(fetch("http://10.10.0.10:22/")).rejects.toThrow(TypeError);
  });

  it("en-têtes Headers, type de contenu du script, octets ; corps refusés", async () => {
    const seen: NetCall[] = [];
    const fetch = createSimulatedFetch(async (call) => {
      seen.push(call);
      return { ok: true, status: 200, headers: { "X-B": "2", "x-a": "1" }, body: "" };
    });
    const r = await fetch("http://h/", {
      method: "PUT",
      headers: new Headers({ "Content-Type": "application/json", Host: "ignoré" }),
      body: new TextEncoder().encode('{"é":1}'),
    });
    const sent = seen[0].kind === "http" ? seen[0] : null;
    expect(sent?.body).toBe('{"é":1}');
    expect(sent?.headers).toMatchObject({ Host: "h", "content-type": "application/json", "Content-Length": "8" });
    expect([...r.headers]).toEqual([
      ["x-a", "1"],
      ["x-b", "2"],
    ]);
    await expect(fetch("http://h/", { body: "x" })).rejects.toThrow("Request with GET/HEAD method cannot have body.");
    await expect(fetch("http://h/", { method: "POST", body: new Blob(["x"]) })).rejects.toThrow("corps de requête non simulé");
    expect(seen).toHaveLength(1);
  });

  it("redirections : redirect: \"error\", et au plus 20", async () => {
    let n = 0;
    const fetch = createSimulatedFetch(async () => {
      n++;
      return { ok: true, status: 301, headers: { Location: "/boucle" }, body: "" };
    });
    await expect(fetch("http://h/", { redirect: "error" })).rejects.toThrow("unexpected redirect");
    n = 0;
    await expect(fetch("http://h/")).rejects.toThrow("redirect count exceeded");
    expect(n).toBe(21);
  });

  it("limite atteinte : message CyberLab", async () => {
    const fetch = createSimulatedFetch(async () => ({ ok: false, error: "limit", message: "CyberLab : limite de 500 requêtes par script" }));
    await expect(fetch("http://h/")).rejects.toThrow("fetch failed: CyberLab : limite de 500 requêtes par script");
  });

  it("dans l'Atelier (pas de réseau) : TypeError avec le message français, sans appel", async () => {
    const fetch = createSimulatedFetch(null);
    await expect(fetch("http://10.10.0.10/")).rejects.toThrow(OFFLINE_MESSAGE);
  });
});
