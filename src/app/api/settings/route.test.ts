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

import { GET, PUT } from "./route";

const ID = { A: { id: "ua", username: "ua", email: "ua@x.fr" }, B: { id: "ub", username: "ub", email: "ub@x.fr" } };
const put = (body: unknown, { raw = false, type = "application/json" } = {}) =>
  PUT(
    new Request("http://localhost/api/settings", {
      method: "PUT",
      headers: { "content-type": type },
      body: raw ? (body as string) : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  t = createTestDb();
  for (const u of Object.values(ID)) t.db.insert(user).values({ id: u.id, name: u.id, email: u.email, username: u.username }).run();
  current = ID.A;
});
afterEach(() => t.close());

describe("/api/settings", () => {
  it("401 sans session", async () => {
    current = null;
    expect((await GET()).status).toBe(401);
    expect((await put({ theme: "clair" })).status).toBe(401);
  });

  it("thème par défaut, puis enregistré sur le compte", async () => {
    expect(await (await GET()).json()).toEqual({ theme: "cyberlab" });
    const r = await put({ theme: "clair" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ theme: "clair" });
    expect(await (await GET()).json()).toEqual({ theme: "clair" });
    current = ID.B;
    expect(await (await GET()).json()).toEqual({ theme: "cyberlab" });
  });

  it("pas de mise en cache de la réponse", async () => {
    expect((await GET()).headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    [{ theme: "sombre" }],
    [{ theme: "Clair" }],
    [{ theme: 1 }],
    [{}],
    [{ theme: "clair", autre: true }],
    [["clair"]],
    ["clair"],
    [null],
  ])("400 pour %j", async (body) => {
    const r = await put(body);
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/thème/i);
    expect(await (await GET()).json()).toEqual({ theme: "cyberlab" });
  });

  it("400 pour un JSON illisible, 415 hors JSON, 413 pour un corps trop gros", async () => {
    expect((await put("{", { raw: true })).status).toBe(400);
    expect((await put("theme=clair", { raw: true, type: "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await put({ theme: "clair", pad: "x".repeat(5000) })).status).toBe(413);
  });
});
