import { describe, expect, it } from "vitest";
import { EventLog } from "../../engine/events/eventLog";
import { performNetCall } from "../../engine/net/netCalls";
import type { NetCall } from "../../engine/net/types";
import { createInitiationWorld } from "./world";

/** Réseau simulé de l'initiation tel que le voient les scripts (requests, socket, fetch). */
function setup() {
  const world = createInitiationWorld(() => new Date("2026-01-01T00:00:00Z"));
  const events = new EventLog();
  return { events, call: (c: NetCall) => performNetCall(world, events, c) };
}

const http = (method: string, path: string, body = "", headers: Record<string, string> = {}): NetCall => ({
  kind: "http",
  host: "10.10.0.10",
  port: 80,
  method,
  path,
  headers: { Host: "10.10.0.10", ...headers },
  body,
});

describe("performNetCall sur le monde de l'initiation", () => {
  it("GET / → 200 et événement http_request", () => {
    const { events, call } = setup();
    const r = call(http("GET", "/"));
    expect(r).toMatchObject({ ok: true, status: 200 });
    expect(r.ok && r.body).toContain("webadmin");
    expect(events.all()).toEqual([{ type: "http_request", host: "10.10.0.10", port: 80, method: "GET", path: "/", status: 200 }]);
  });

  it("TCP 22 → bannière SSH et port_discovered", () => {
    const { events, call } = setup();
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 22 })).toEqual({
      ok: true,
      banner: "SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.10\r\n",
    });
    expect(events.all()).toEqual([{ type: "port_discovered", host: "10.10.0.10", port: 22 }]);
  });

  it("TCP 8080 → refused ; hôte 10.10.0.99 → unreachable", () => {
    const { events, call } = setup();
    expect(call({ kind: "tcp", host: "10.10.0.10", port: 8080 })).toMatchObject({ ok: false, error: "refused" });
    expect(call({ kind: "tcp", host: "10.10.0.99", port: 80 })).toMatchObject({ ok: false, error: "unreachable" });
    expect(call(http("GET", "/", "", {}))).toMatchObject({ ok: true });
    expect(events.all()).toHaveLength(1);
  });

  it("POST /login avec les identifiants du commentaire → flag et login_success (comme curl -d)", () => {
    const { events, call } = setup();
    const r = call(
      http("POST", "/login", "user=webadmin&pass=Pixel2024%21", { "Content-Type": "application/x-www-form-urlencoded" }),
    );
    expect(r.ok && r.body).toContain("CYBERLAB{premier_contact_reussi}");
    expect(events.all()).toEqual([
      { type: "login_success", host: "10.10.0.10", service: "http", user: "webadmin" },
      { type: "http_request", host: "10.10.0.10", port: 80, method: "POST", path: "/login", status: 200 },
    ]);
  });
});
