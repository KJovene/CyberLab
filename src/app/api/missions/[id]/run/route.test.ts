import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/server/db/client";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import { user } from "@/server/db/schema";
import { RunRestartedError } from "@/server/progress";
import { getReplayPool, ReplayAbortedError, ReplayBusyError, ReplayUnavailableError } from "@/server/replay/pool";

let t: ReturnType<typeof createTestDb>;
let current: { id: string; username: string; email: string } | null;

const sessionCalls: unknown[] = [];
vi.mock("@/server/session", () => ({
  getCurrentUser: async (opts?: unknown) => {
    sessionCalls.push(opts);
    return current;
  },
}));
let saveHook: (() => Promise<never>) | null = null;
vi.mock("@/server/progress", async (orig) => {
  const mod = await orig<typeof import("@/server/progress")>();
  return { ...mod, saveRun: (...a: Parameters<typeof mod.saveRun>) => (saveHook ? saveHook() : mod.saveRun(...a)) };
});
vi.mock("@/server/db/client", async (orig) => ({
  ...(await orig<typeof import("@/server/db/client")>()),
  getDb: () => t.db,
}));

import { MAX_RUN_BODY_BYTES as MAX_BODY_BYTES } from "@/server/progress";
import { DELETE, GET, PUT } from "./route";

const SOLUTION = [
  "cat mission.txt",
  "nmap 10.10.0.10",
  "curl http://10.10.0.10/",
  'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
  "submit CYBERLAB{premier_contact_reussi}",
].map((line) => ({ type: "cmd", line }));

const ctx = (id = "initiation") => ({ params: Promise.resolve({ id }) });
const url = (id = "initiation") => `http://localhost/api/missions/${id}/run`;
const put = (body: unknown, id?: string, raw = false) =>
  PUT(
    new Request(url(id), { method: "PUT", headers: { "content-type": "application/json" }, body: raw ? (body as string) : JSON.stringify(body) }),
    ctx(id),
  );

beforeEach(() => {
  saveHook = null;
  t = createTestDb();
  t.db.insert(user).values({ id: "u1", name: "u1", email: "u1@x.fr", username: "u1" }).run();
  current = { id: "u1", username: "u1", email: "u1@x.fr" };
});
afterEach(() => t.close());

describe("/api/missions/[id]/run", () => {
  it("401 sans session", async () => {
    current = null;
    expect((await GET(new Request(url()), ctx())).status).toBe(401);
    expect((await put({ actions: [] })).status).toBe(401);
    expect((await DELETE(new Request(url(), { method: "DELETE" }), ctx())).status).toBe(401);
  });

  it("400 sur JSON invalide ou corps mal formé", async () => {
    const r = await put("{pas du json", undefined, true);
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String) });
    expect((await put({ actions: "x" })).status).toBe(400);
    expect((await put({})).status).toBe(400);
  });

  it("400 sur action mal formée ou commande trop longue", async () => {
    expect((await put({ actions: [{ type: "cmd" }] })).status).toBe(400);
    expect((await put({ actions: [{ line: "ls" }] })).status).toBe(400);
    expect((await put({ actions: ["ls"] })).status).toBe(400);
    expect((await put({ actions: [{ type: "cmd", line: "a".repeat(501) }] })).status).toBe(400);
    expect((await put({ actions: [{ type: "futur", data: "x".repeat(3000) }] })).status).toBe(400);
  });

  it("action de type inconnu (client plus récent) : conservée telle quelle, sans effet", async () => {
    const foreign = { type: "fix", file: "/etc/nginx.conf" };
    const r = await put({ actions: [SOLUTION[0], foreign, SOLUTION[1]] });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ done: 2 });
    expect((await (await GET(new Request(url()), ctx())).json()).actions).toEqual([SOLUTION[0], foreign, SOLUTION[1]]);
  });

  it("plafond du corps en octets : 2 000 commandes de 500 caractères non ASCII (même échappés) passent", async () => {
    for (const ch of ["é", "😀", "\u0001"]) {
      const line = ch.repeat(Math.floor(500 / ch.length));
      const body = JSON.stringify({ actions: Array.from({ length: 2000 }, () => ({ type: "cmd", line })) });
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(MAX_BODY_BYTES);
      saveHook = async () => {
        throw new ReplayBudgetError();
      };
      // Le corps est accepté et validé : seul le rejeu (simulé) est refusé.
      expect((await put(body, undefined, true)).status).toBe(422);
    }
    expect((await put("x".repeat(MAX_BODY_BYTES + 1), undefined, true)).status).toBe(413);
  });

  it("GET : partie illisible signalée, sans actions", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    t.client
      .prepare("insert into mission_runs (user_id, mission_id, actions, started_at, updated_at) values ('u1', 'initiation', '{oups', 0, 0)")
      .run();
    const body = await (await GET(new Request(url()), ctx())).json();
    expect(body).toEqual({ readable: false, startedAt: new Date(0).toISOString() });
    spy.mockRestore();
  });

  it("413 au-delà de 2 000 actions ou d'un corps trop gros", async () => {
    expect((await put({ actions: Array.from({ length: 2001 }, () => ({ type: "hint" })) })).status).toBe(413);
    const big = new Request(url(), {
      method: "PUT",
      headers: { "content-type": "application/json", "content-length": "99999999" },
      body: JSON.stringify({ actions: [] }),
    });
    expect((await PUT(big, ctx())).status).toBe(413);
    expect((await put("x".repeat(MAX_BODY_BYTES + 1), undefined, true)).status).toBe(413);
  });

  it("415 sans content-type JSON ; 413 sur un corps sans longueur annoncée qui dépasse le plafond", async () => {
    const bare = new Request(url(), { method: "PUT", body: JSON.stringify({ actions: [] }) });
    expect((await PUT(bare, ctx())).status).toBe(415);
    const chunk = new TextEncoder().encode("x".repeat(1_000_000));
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        sent++;
        c.enqueue(chunk);
      },
    });
    const chunked = new Request(url(), { method: "PUT", headers: { "content-type": "application/json" }, body, duplex: "half" } as RequestInit);
    expect((await PUT(chunked, ctx())).status).toBe(413);
    // Lecture arrêtée au plafond : pas tout le flux.
    expect(sent).toBeLessThan(Math.ceil(MAX_BODY_BYTES / 1_000_000) + 8);
  });

  it("lit la session avec prolongation (le cookie prolongé part avec la réponse)", async () => {
    sessionCalls.length = 0;
    await GET(new Request(url()), ctx());
    await put({ actions: [] });
    await DELETE(new Request(url(), { method: "DELETE" }), ctx());
    expect(sessionCalls).toEqual([{ refresh: true }, { refresh: true }, { refresh: true }]);
  });

  it("403 : sauvegarde d'une mission verrouillée (boulangerie avant l'initiation), rien n'est enregistré", async () => {
    const actions = [{ type: "cmd", line: "nmap 10.10.1.10" }];
    const r = await put({ actions }, "boulangerie");
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "Cette mission n'est pas encore débloquée." });
    expect(await (await GET(new Request(url("boulangerie")), ctx("boulangerie"))).json()).toBeNull();
    // Initiation réussie : la mission 1 s'ouvre.
    expect((await put({ actions: SOLUTION })).status).toBe(200);
    const ok = await put({ actions }, "boulangerie");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ done: 1, total: 6, captured: false });
  });

  it("404 mission inconnue", async () => {
    expect((await GET(new Request(url("inexistante")), ctx("inexistante"))).status).toBe(404);
    expect((await put({ actions: [] }, "inexistante")).status).toBe(404);
  });

  it("GET renvoie null sans partie, PUT puis GET aller-retour, DELETE 204", async () => {
    let r: Response = await GET(new Request(url()), ctx());
    expect(r.status).toBe(200);
    expect(await r.json()).toBeNull();

    r = await put({ actions: SOLUTION, captured: false, xp: 9999 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ done: 5, total: 5, captured: true, xpEarned: 100 });

    r = await GET(new Request(url()), ctx());
    const body = await r.json();
    expect(body.actions).toEqual(SOLUTION);
    expect(typeof body.startedAt).toBe("string");

    r = await DELETE(new Request(url(), { method: "DELETE" }), ctx());
    expect(r.status).toBe(204);
    expect((await DELETE(new Request(url(), { method: "DELETE" }), ctx())).status).toBe(204);
    expect(await (await GET(new Request(url()), ctx())).json()).toBeNull();
  });

  it("ne fait confiance qu'aux actions : captured/xp du client sont ignorés", async () => {
    const r = await put({ actions: SOLUTION.slice(0, 1), captured: true, xp: 9999, done: 5 });
    expect(await r.json()).toMatchObject({ done: 1, captured: false, xpEarned: 0 });
    expect(t.client.prepare("select captured, done from mission_runs").get()).toEqual({ captured: 0, done: 1 });
    expect(t.client.prepare("select count(*) n from mission_progress").get()).toEqual({ n: 0 });
  });

  it("startedAt du navigateur : retenu à la première sauvegarde, puis ignoré ; mal formé : 400", async () => {
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    expect((await put({ actions: SOLUTION.slice(0, 1), startedAt })).status).toBe(200);
    expect((await (await GET(new Request(url()), ctx())).json()).startedAt).toBe(startedAt);
    const later = new Date(Date.now() - 1_000).toISOString();
    expect((await put({ actions: SOLUTION.slice(0, 2), startedAt: later })).status).toBe(200);
    expect((await (await GET(new Request(url()), ctx())).json()).startedAt).toBe(startedAt);
    for (const bad of ["hier", 12, null, "2026-13-45T00:00:00Z"]) {
      const r = await put({ actions: SOLUTION.slice(0, 2), startedAt: bad });
      expect(r.status, String(bad)).toBe(400);
      expect(await r.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("422 si le rejeu dépasse le budget", async () => {
    saveHook = async () => {
      throw new ReplayBudgetError();
    };
    const r = await put({ actions: [] });
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ error: "Cette partie est trop lourde à vérifier." });
  });

  it.each(["memory", "timeout", "crash"] as const)("422 si le processus de rejeu est arrêté (%s), rien n'est enregistré", async (reason) => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    saveHook = async () => {
      throw new ReplayAbortedError(reason);
    };
    const r = await put({ actions: SOLUTION });
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ error: "Cette partie est trop lourde à vérifier." });
    expect(await (await GET(new Request(url()), ctx())).json()).toBeNull();
    spy.mockRestore();
  });

  it("503 si la file des rejeux est pleine (serveur occupé), avec Retry-After", async () => {
    saveHook = async () => {
      throw new ReplayBusyError();
    };
    const r = await put({ actions: SOLUTION });
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("2");
    expect(await r.json()).toEqual({ error: "Le serveur est occupé, réessaie dans un instant." });
  });

  it("503 aussi si le processus de rejeu est indisponible", async () => {
    saveHook = async () => {
      throw new ReplayUnavailableError();
    };
    const r = await put({ actions: SOLUTION });
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "Le serveur est occupé, réessaie dans un instant." });
  });

  it("409 si la partie a été recommencée pendant le rejeu", async () => {
    saveHook = async () => {
      throw new RunRestartedError();
    };
    const r = await put({ actions: SOLUTION });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "Cette partie a été recommencée entre-temps.", code: "restarted" });
  });

  it("le rejeu d'une sauvegarde passe par le processus de rejeu de production", async () => {
    const before = getReplayPool().stats().completed;
    expect((await put({ actions: SOLUTION })).status).toBe(200);
    expect(getReplayPool().stats().completed).toBe(before + 1);
  });

  it("500 JSON français sur erreur interne", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    saveHook = async () => {
      throw new Error("boom");
    };
    const r = await put({ actions: [] });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "Erreur interne, réessaie dans un instant." });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("429 si une sauvegarde est déjà en cours pour l'utilisateur", async () => {
    const [a, b] = await Promise.all([put({ actions: SOLUTION }), put({ actions: SOLUTION })]);
    expect([a.status, b.status].sort()).toEqual([200, 429]);
    expect(await (a.status === 429 ? a : b).json()).toEqual({ error: "Une sauvegarde est déjà en cours." });
    expect((await put({ actions: SOLUTION })).status).toBe(200);
  });

  it("400 JSON si la lecture du corps échoue (client interrompu)", async () => {
    const body = new ReadableStream({
      pull(c) {
        c.error(new Error("aborted"));
      },
    });
    const req = new Request(url(), { method: "PUT", headers: { "content-type": "application/json" }, body, duplex: "half" } as RequestInit);
    const r = await PUT(req, ctx());
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });
});
