import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/server/db/client";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import { user } from "@/server/db/schema";

let t: ReturnType<typeof createTestDb>;
let current: { id: string; username: string; email: string } | null;

vi.mock("@/server/session", () => ({ getCurrentUser: async () => current }));
let saveHook: (() => Promise<never>) | null = null;
vi.mock("@/server/progress", async (orig) => {
  const mod = await orig<typeof import("@/server/progress")>();
  return { ...mod, saveRun: (...a: Parameters<typeof mod.saveRun>) => (saveHook ? saveHook() : mod.saveRun(...a)) };
});
vi.mock("@/server/db/client", async (orig) => ({
  ...(await orig<typeof import("@/server/db/client")>()),
  getDb: () => t.db,
}));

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

  it("400 sur action inconnue ou commande trop longue", async () => {
    expect((await put({ actions: [{ type: "rm" }] })).status).toBe(400);
    expect((await put({ actions: [{ type: "cmd", line: "a".repeat(501) }] })).status).toBe(400);
  });

  it("413 au-delà de 2 000 actions ou d'un corps trop gros", async () => {
    expect((await put({ actions: Array.from({ length: 2001 }, () => ({ type: "hint" })) })).status).toBe(413);
    const big = new Request(url(), {
      method: "PUT",
      headers: { "content-length": "99999999" },
      body: JSON.stringify({ actions: [] }),
    });
    expect((await PUT(big, ctx())).status).toBe(413);
    expect((await put("x".repeat(2_000_000), undefined, true)).status).toBe(413);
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

  it("422 si le rejeu dépasse le budget", async () => {
    saveHook = async () => {
      throw new ReplayBudgetError();
    };
    const r = await put({ actions: [] });
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ error: "Cette partie est trop lourde à vérifier." });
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
    const req = new Request(url(), { method: "PUT", body: "{}" });
    vi.spyOn(req, "text").mockRejectedValue(new Error("aborted"));
    const r = await PUT(req, ctx());
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });
});
