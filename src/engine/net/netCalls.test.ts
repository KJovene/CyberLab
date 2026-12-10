import { describe, expect, it } from "vitest";
import { EventLog } from "../events/eventLog";
import { makeTestWorld } from "../testing/fixtures";
import { performNetCall, serviceBanner } from "./netCalls";
import { isValidNetCall, MAX_NET_CALL_CHARS, type NetCall } from "./types";

const get = (path: string, over: Partial<Extract<NetCall, { kind: "http" }>> = {}): NetCall => ({
  kind: "http",
  host: "10.10.0.10",
  port: 80,
  method: "GET",
  path,
  headers: { Host: "10.10.0.10", "User-Agent": "python-requests/2.32.3" },
  body: "",
  ...over,
});

function setup() {
  const world = makeTestWorld();
  const events = new EventLog();
  return { world, events, call: (c: NetCall) => performNetCall(world, events, c) };
}

describe("performNetCall : HTTP", () => {
  it("GET / → 200 et événement http_request (comme curl)", () => {
    const { events, call } = setup();
    const r = call(get("/"));
    expect(r).toMatchObject({ ok: true, status: 200, body: "<h1>Test</h1>" });
    expect(r.ok && r.headers?.Server).toBe("nginx/1.18.0");
    expect(events.all()).toEqual([
      { type: "http_request", host: "10.10.0.10", port: 80, method: "GET", path: "/", status: 200 },
    ]);
  });

  it("chaîne de requête et formulaire POST transmis au service", () => {
    const { events, call } = setup();
    const ok = call(
      get("/login?x=1", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "user=admin&pass=admin",
      }),
    );
    expect(ok).toMatchObject({ ok: true, status: 200, body: "OK" });
    expect(events.all().at(-1)).toMatchObject({ method: "POST", path: "/login", status: 200 });
    const ko = call(get("/login", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "user=admin&pass=admin" }));
    expect(ko).toMatchObject({ status: 401 });
  });

  it("par nom d'hôte, et erreurs de connexion", () => {
    const { events, call } = setup();
    expect(call(get("/", { host: "web01.test.local" }))).toMatchObject({ ok: true, status: 200 });
    expect(call(get("/", { host: "inconnu.local" }))).toMatchObject({ ok: false, error: "unresolved" });
    expect(call(get("/", { host: "10.10.0.99" }))).toMatchObject({ ok: false, error: "unreachable" });
    expect(call(get("/", { port: 8080 }))).toMatchObject({ ok: false, error: "refused" });
    expect(events.all()).toHaveLength(1);
  });

  it("HTTP vers un service qui ne parle pas HTTP : bannière, sans statut", () => {
    const { events, call } = setup();
    expect(call(get("/", { port: 22 }))).toEqual({ ok: true, banner: "SSH-2.0-OpenSSH_8.9p1\r\n" });
    expect(events.all()).toEqual([]);
  });
});

describe("performNetCall : TCP", () => {
  it("port ouvert : bannière SSH et événement port_discovered", () => {
    const { events, call } = setup();
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 22 })).toEqual({ ok: true, banner: "SSH-2.0-OpenSSH_8.9p1\r\n" });
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 80 })).toEqual({ ok: true });
    expect(events.all()).toEqual([
      { type: "port_discovered", host: "10.10.0.10", port: 22 },
      { type: "port_discovered", host: "10.10.0.10", port: 80 },
    ]);
  });

  it("refusé, injoignable, hôte éteint, nom inconnu", () => {
    const { world, events, call } = setup();
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 8080 })).toMatchObject({ ok: false, error: "refused" });
    expect(call({ kind: "tcp", host: "10.10.0.99", port: 22 })).toMatchObject({ ok: false, error: "unreachable" });
    expect(call({ kind: "tcp", host: "nulle.part", port: 22 })).toMatchObject({ ok: false, error: "unresolved" });
    world.hosts[1].up = false;
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 22 })).toMatchObject({ ok: false, error: "unreachable" });
    expect(events.all()).toEqual([]);
  });

  it("requête HTTP brute envoyée sur la socket : réponse HTTP brute, mêmes événements que curl", () => {
    const { events, call } = setup();
    const r = call({ kind: "tcp", host: "10.10.0.10", port: 80, send: "GET / HTTP/1.1\r\nHost: 10.10.0.10\r\n\r\n" });
    expect(r.ok).toBe(true);
    const raw = r.ok ? r.body ?? "" : "";
    expect(raw.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
    expect(raw).toContain("\r\nServer: nginx/1.18.0\r\n");
    expect(raw.endsWith("\r\n\r\n<h1>Test</h1>")).toBe(true);
    expect(events.all()).toEqual([
      { type: "http_request", host: "10.10.0.10", port: 80, method: "GET", path: "/", status: 200 },
    ]);
  });

  it("données envoyées à un service non HTTP : ignorées", () => {
    const { events, call } = setup();
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 22, send: "SSH-2.0-test\r\n" })).toEqual({ ok: true });
    expect(events.all()).toEqual([]);
  });
});

describe("performNetCall : DNS", () => {
  it("résout un nom d'hôte du monde, une IP telle quelle, sinon unresolved", () => {
    const { events, call } = setup();
    expect(call({ kind: "dns", host: "web01.test.local" })).toEqual({ ok: true, address: "10.10.0.10" });
    expect(call({ kind: "dns", host: "10.10.0.99" })).toEqual({ ok: true, address: "10.10.0.99" });
    expect(call({ kind: "dns", host: "nulle.part" })).toMatchObject({ ok: false, error: "unresolved" });
    expect(events.all()).toEqual([]);
  });
});

describe("déterminisme", () => {
  it("mêmes événements quelle que soit l'horloge (seul l'en-tête Date change)", () => {
    const run = (clock: () => Date) => {
      const world = makeTestWorld(clock);
      const events = new EventLog();
      const results = [get("/"), { kind: "tcp", host: "10.10.0.10", port: 22 } as NetCall].map((c) =>
        performNetCall(world, events, c),
      );
      return { events: events.all(), results };
    };
    const a = run(() => new Date("2026-01-01T00:00:00Z"));
    const b = run(() => new Date("2031-07-15T13:47:12Z"));
    expect(b.events).toEqual(a.events);
    expect(b.results[1]).toEqual(a.results[1]);
  });
});

describe("serviceBanner", () => {
  it("bannière OpenSSH avec la révision de la distribution", () => {
    expect(
      serviceBanner({
        port: 22,
        protocol: "tcp",
        name: "ssh",
        version: "OpenSSH 8.9p1 Ubuntu 3ubuntu0.10 (Ubuntu Linux; protocol 2.0)",
      }),
    ).toBe("SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.10\r\n");
    expect(serviceBanner({ port: 80, protocol: "tcp", name: "http", version: "nginx 1.18.0" })).toBeUndefined();
  });
});

describe("isValidNetCall", () => {
  it("forme exacte, port, méthode et taille", () => {
    expect(isValidNetCall(get("/"))).toBe(true);
    expect(isValidNetCall({ kind: "tcp", host: "h", port: 1 })).toBe(true);
    expect(isValidNetCall({ kind: "dns", host: "h" })).toBe(true);
    expect(isValidNetCall({ kind: "tcp", host: "h", port: 0 })).toBe(false);
    expect(isValidNetCall({ kind: "tcp", host: "h", port: 65536 })).toBe(false);
    expect(isValidNetCall({ kind: "tcp", host: "", port: 22 })).toBe(false);
    expect(isValidNetCall({ kind: "tcp", host: "h", port: 22, extra: 1 })).toBe(false);
    expect(isValidNetCall(get("/", { method: "GET /x" }))).toBe(false);
    expect(isValidNetCall(get("/", { body: "x".repeat(MAX_NET_CALL_CHARS) }))).toBe(false);
    expect(isValidNetCall({ kind: "ftp", host: "h", port: 21 })).toBe(false);
  });
});
