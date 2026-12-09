import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "./db/client";
import { createAuth } from "./auth";

const SECRET = "test-secret-0123456789-abcdefghijklmnop";
const DAY = 24 * 60 * 60 * 1000;

let testDb: ReturnType<typeof createTestDb>;
let auth: ReturnType<typeof createAuth>;
let requestHeaders = new Headers();

vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
vi.mock("./auth", async (orig) => ({ ...(await orig<typeof import("./auth")>()), getAuth: () => auth }));

import { getCurrentUser } from "./session";

beforeEach(async () => {
  testDb = createTestDb();
  auth = createAuth(testDb.db, { secret: SECRET, baseURL: "http://localhost:3000", rateLimit: false });
  const res = await auth.api.signUpEmail({
    body: { name: "neo", username: "neo", email: "neo@example.com", password: "correct-horse-42" },
    returnHeaders: true,
  });
  requestHeaders = new Headers({ cookie: res.headers.get("set-cookie")!.split(";")[0] });
});
afterEach(() => testDb.close());

const expiresAt = () => (testDb.client.prepare("select expires_at e from session").get() as { e: number }).e;
/** Vieillit la session : créée il y a deux jours (au-delà de `updateAge`, 1 jour par défaut). */
const age = () => testDb.client.prepare("update session set expires_at = ?").run(Date.now() + 5 * DAY);

describe("auth : plugin nextCookies", () => {
  it("est le dernier plugin (il relaie les Set-Cookie de auth.api vers Next)", () => {
    expect(auth.options.plugins.at(-1)?.id).toBe("next-cookies");
  });
});

describe("getCurrentUser : prolongation de la session", () => {
  it("par défaut (composants serveur) : ne prolonge pas la session en base, le cookie ne pourrait pas suivre", async () => {
    age();
    const before = expiresAt();
    expect(await getCurrentUser()).toMatchObject({ username: "neo" });
    expect(expiresAt()).toBe(before);
  });

  it("refresh: true (route handlers) : prolonge la session au-delà de updateAge", async () => {
    age();
    expect(await getCurrentUser({ refresh: true })).toMatchObject({ username: "neo" });
    expect(expiresAt()).toBeGreaterThan(Date.now() + 6.9 * DAY);
  });
});
