import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/server/db/client";
import { user } from "@/server/db/schema";

let t: ReturnType<typeof createTestDb>;
let current: { id: string; username: string; email: string } | null;

vi.mock("@/server/session", () => ({ getCurrentUser: async () => current }));
vi.mock("@/server/db/client", async (orig) => ({
  ...(await orig<typeof import("@/server/db/client")>()),
  getDb: () => t.db,
}));

import { MAX_FILE_BYTES } from "@/lib/limits";
import { GET, POST } from "./route";
import * as one from "./[...path]/route";

const ID = { A: { id: "ua", username: "ua", email: "ua@x.fr" }, B: { id: "ub", username: "ub", email: "ub@x.fr" } };
const req = (method: string, body?: unknown, raw = false) =>
  new Request("http://localhost/api/files", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body),
  });
const ctx = (...path: string[]) => ({ params: Promise.resolve({ path }) });
const post = (body: unknown, raw = false) => POST(req("POST", body, raw));
const put = (p: string[], body: unknown) => one.PUT(req("PUT", body), ctx(...p));

beforeEach(() => {
  t = createTestDb();
  for (const u of Object.values(ID)) t.db.insert(user).values({ id: u.id, name: u.id, email: u.email, username: u.username }).run();
  current = ID.A;
});
afterEach(() => t.close());

describe("/api/files", () => {
  it("401 sans session sur toutes les routes", async () => {
    current = null;
    expect((await GET()).status).toBe(401);
    expect((await post({ path: "a.py" })).status).toBe(401);
    expect((await one.GET(req("GET"), ctx("a.py"))).status).toBe(401);
    expect((await put(["a.py"], { content: "" })).status).toBe(401);
    expect((await one.PATCH(req("PATCH", { to: "b.py" }), ctx("a.py"))).status).toBe(401);
    expect((await one.DELETE(req("DELETE"), ctx("a.py"))).status).toBe(401);
  });

  it("liste (avec exemples), création 201, lecture, remplacement, renommage, suppression", async () => {
    const list = await (await GET()).json();
    expect(list.files.map((f: { path: string }) => f.path)).toEqual(["exemples/bonjour.py", "exemples/requete_http.js"]);

    const c = await post({ path: "dossier/a.py", content: "print(1)" });
    expect(c.status).toBe(201);
    expect(await c.json()).toMatchObject({ path: "dossier/a.py", content: "print(1)", language: "python" });

    const g = await one.GET(req("GET"), ctx("dossier", "a.py"));
    expect(await g.json()).toMatchObject({ content: "print(1)" });

    const u = await put(["dossier", "a.py"], { content: "print(2)" });
    expect(u.status).toBe(200);
    expect(await u.json()).toMatchObject({ content: "print(2)" });
    expect((await put(["nouveau.js"], { content: "1" })).status).toBe(201);

    const p = await one.PATCH(req("PATCH", { to: "b.py" }), ctx("dossier", "a.py"));
    expect(await p.json()).toEqual({ path: "b.py" });
    expect((await one.GET(req("GET"), ctx("dossier", "a.py"))).status).toBe(404);

    expect((await one.DELETE(req("DELETE"), ctx("b.py"))).status).toBe(204);
    expect((await one.DELETE(req("DELETE"), ctx("b.py"))).status).toBe(404);
  });

  it("400 : chemin invalide, JSON invalide, champs mal typés", async () => {
    expect((await post({ path: "../x.py" })).status).toBe(400);
    expect((await post({ path: "a.txt" })).status).toBe(400);
    expect((await post({ path: "a".repeat(118) + ".py" })).status).toBe(400);
    expect((await post({ path: "a.py", content: 3 })).status).toBe(400);
    expect((await post("{nope", true)).status).toBe(400);
    expect((await post([1])).status).toBe(400);
    expect((await one.GET(req("GET"), ctx("..", "x.py"))).status).toBe(400);
    expect((await one.GET(req("GET"), ctx(".", "x.py"))).status).toBe(400);
    expect((await one.GET(req("GET"), ctx("a", "", "b.py"))).status).toBe(400);
    // segment décodé contenant « / » ou « .. » : validé après jonction
    expect((await one.GET(req("GET"), ctx("a/../b.py"))).status).toBe(400);
    expect((await put(["a.py"], { content: 1 })).status).toBe(400);
    expect((await one.PATCH(req("PATCH", { to: 1 }), ctx("a.py"))).status).toBe(400);
    await put(["a.py"], { content: "" });
    expect((await one.PATCH(req("PATCH", { to: "../b.py" }), ctx("a.py"))).status).toBe(400);
  });

  it("404 sur fichier absent, y compris renommage", async () => {
    expect((await one.GET(req("GET"), ctx("rien.py"))).status).toBe(404);
    expect((await one.PATCH(req("PATCH", { to: "b.py" }), ctx("rien.py"))).status).toBe(404);
  });

  it("409 : création d'un chemin existant, renommage vers un chemin existant, 201e fichier", async () => {
    expect((await post({ path: "a.py" })).status).toBe(201);
    expect((await post({ path: "a.py" })).status).toBe(409);
    await post({ path: "b.py" });
    expect((await one.PATCH(req("PATCH", { to: "b.py" }), ctx("a.py"))).status).toBe(409);
    // a.py et b.py existent (aucune liste lue : pas d'exemples) ; on remplit jusqu'à 200
    for (let i = 2; i < 200; i++) expect((await post({ path: `f${i}.py` })).status).toBe(201);
    const r = await post({ path: "de-trop.py" });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });

  it("413 : contenu de 100 001 octets (100 000 acceptés, y compris multi-octets), corps trop gros", async () => {
    expect(MAX_FILE_BYTES).toBe(100_000);
    expect((await put(["ok.py"], { content: "a".repeat(100_000) })).status).toBe(201);
    expect((await put(["gros.py"], { content: "a".repeat(100_001) })).status).toBe(413);
    expect((await post({ path: "gros.py", content: "a".repeat(100_001) })).status).toBe(413);
    expect((await put(["accents.py"], { content: "é".repeat(50_000) })).status).toBe(201);
    expect((await put(["accents2.py"], { content: "é".repeat(50_000) + "a" })).status).toBe(413);
    expect((await post({ path: "accents3.py", content: "é".repeat(50_000) + "a" })).status).toBe(413);
    const huge = new Request("http://localhost/api/files", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(10_000_000) },
      body: "{}",
    });
    expect((await POST(huge)).status).toBe(413);
    const bigBody = JSON.stringify({ path: "x.py", content: "a".repeat(MAX_FILE_BYTES * 7) });
    expect((await post(bigBody, true)).status).toBe(413);
  });

  it("415 sans content-type JSON sur les routes de modification", async () => {
    const bare = (method: string) => new Request("http://localhost/api/files", { method, body: JSON.stringify({ path: "a.py", content: "", to: "b.py" }) });
    expect((await POST(bare("POST"))).status).toBe(415);
    expect((await one.PUT(bare("PUT"), ctx("a.py"))).status).toBe(415);
    expect((await one.PATCH(bare("PATCH"), ctx("a.py"))).status).toBe(415);
    const r = await POST(
      new Request("http://localhost/api/files", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" }),
    );
    expect(r.status).toBe(415);
    expect(await r.json()).toEqual({ error: expect.any(String) });
  });

  it("isolation : B ne voit, ne lit, ne modifie ni ne supprime les fichiers de A", async () => {
    await post({ path: "secret.py", content: "mdp" });
    current = ID.B;
    const list = await (await GET()).json();
    expect(list.files.map((f: { path: string }) => f.path)).not.toContain("secret.py");
    expect((await one.GET(req("GET"), ctx("secret.py"))).status).toBe(404);
    expect((await one.DELETE(req("DELETE"), ctx("secret.py"))).status).toBe(404);
    expect((await one.PATCH(req("PATCH", { to: "x.py" }), ctx("secret.py"))).status).toBe(404);
    // PUT sur le même chemin : crée la copie de B, ne touche pas celle de A
    expect((await put(["secret.py"], { content: "b" })).status).toBe(201);
    current = ID.A;
    expect(await (await one.GET(req("GET"), ctx("secret.py"))).json()).toMatchObject({ content: "mdp" });
  });

  it("P3-I1 : GET sans effet de bord sur les fichiers (hors graine unique des exemples)", async () => {
    await post({ path: "a.py", content: "1" });
    const before = await (await GET()).json();
    await one.GET(req("GET"), ctx("a.py"));
    await one.GET(req("GET"), ctx("rien.py"));
    expect(await (await GET()).json()).toEqual(before);
  });
});
