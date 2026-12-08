import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "./db/client";
import { createAuth, getAuthSecret, isRateLimitEnabled } from "./auth";

const SECRET = "test-secret-0123456789-abcdefghijklmnop";
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-42";

type TestDb = ReturnType<typeof createTestDb>;

let testDb: TestDb;
let auth: ReturnType<typeof createAuth>;

beforeEach(() => {
  testDb = createTestDb();
  auth = createAuth(testDb.db, { secret: SECRET, baseURL: BASE, rateLimit: false });
});

afterEach(() => testDb.close());

function signUp(body: { username?: string; email: string; password: string }) {
  return auth.api.signUpEmail({ body: { name: body.username ?? "x", ...body } });
}

/** Erreur levée par une promesse (ou `null` si elle réussit). */
async function errorOf(p: Promise<unknown>): Promise<{ status?: string; body?: { code?: string } } | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return e as { status?: string; body?: { code?: string } };
  }
}

describe("inscription", () => {
  it("crée l'utilisateur avec son pseudo", async () => {
    const res = await signUp({ username: "Neo_42", email: "neo@example.com", password: PASSWORD });
    expect(res.user.email).toBe("neo@example.com");
    const row = testDb.client.prepare("select username, display_username from user").get() as {
      username: string;
      display_username: string;
    };
    expect(row.display_username).toBe("Neo_42");
    expect(row.username).toBe("neo_42");
  });

  it("refuse un mot de passe de 9 caractères", async () => {
    const err = await errorOf(signUp({ username: "neo", email: "neo@example.com", password: "123456789" }));
    expect(err?.body?.code).toBe("PASSWORD_TOO_SHORT");
    expect(testDb.client.prepare("select count(*) n from user").get()).toEqual({ n: 0 });
  });

  it.each(["a", "nom avec espace", "x".repeat(25), "é-accent"])("refuse le pseudo invalide %j", async (username) => {
    const err = await errorOf(signUp({ username, email: "neo@example.com", password: PASSWORD }));
    expect(err).not.toBeNull();
    expect(testDb.client.prepare("select count(*) n from user").get()).toEqual({ n: 0 });
  });

  it("exige un pseudo", async () => {
    const err = await errorOf(
      auth.api.signUpEmail({ body: { name: "neo", email: "neo@example.com", password: PASSWORD } }),
    );
    expect(err?.body?.code).toBe("USERNAME_REQUIRED");
  });

  it("refuse le même e-mail deux fois", async () => {
    await signUp({ username: "neo", email: "neo@example.com", password: PASSWORD });
    const err = await errorOf(signUp({ username: "trinity", email: "neo@example.com", password: PASSWORD }));
    expect(err).not.toBeNull();
    expect(testDb.client.prepare("select count(*) n from user").get()).toEqual({ n: 1 });
  });

  it("refuse un pseudo déjà pris, sans tenir compte de la casse", async () => {
    await signUp({ username: "neo", email: "neo@example.com", password: PASSWORD });
    const err = await errorOf(signUp({ username: "NEO", email: "autre@example.com", password: PASSWORD }));
    expect(err?.body?.code).toBe("USERNAME_IS_ALREADY_TAKEN");
  });

  it("ne stocke pas le mot de passe en clair", async () => {
    await signUp({ username: "neo", email: "neo@example.com", password: PASSWORD });
    const tables = testDb.client
      .prepare("select name from sqlite_master where type = 'table'")
      .all() as { name: string }[];
    for (const { name } of tables) {
      const rows = testDb.client.prepare(`select * from "${name}"`).all() as Record<string, unknown>[];
      for (const row of rows) {
        for (const value of Object.values(row)) {
          expect(String(value)).not.toContain(PASSWORD);
        }
      }
    }
    const account = testDb.client.prepare("select password from account").get() as { password: string };
    expect(account.password.length).toBeGreaterThan(PASSWORD.length);
  });
});

describe("connexion", () => {
  beforeEach(async () => {
    await signUp({ username: "Neo", email: "neo@example.com", password: PASSWORD });
  });

  it("le bon mot de passe ouvre une session lisible avec le cookie", async () => {
    const { headers } = await auth.api.signInEmail({
      body: { email: "neo@example.com", password: PASSWORD },
      returnHeaders: true,
    });
    const setCookie = headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/cyberlab\.session_token=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const cookie = setCookie.split(";")[0];
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe("neo@example.com");
    expect(session?.user.displayUsername).toBe("Neo");
  });

  it("un mauvais mot de passe est refusé", async () => {
    const err = await errorOf(auth.api.signInEmail({ body: { email: "neo@example.com", password: "mauvais-mot-de-passe" } }));
    expect(err?.body?.code).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  it("un e-mail inconnu donne la même erreur qu'un mauvais mot de passe", async () => {
    const err = await errorOf(auth.api.signInEmail({ body: { email: "inconnu@example.com", password: PASSWORD } }));
    expect(err?.body?.code).toBe("INVALID_EMAIL_OR_PASSWORD");
  });
});

describe("limitation des tentatives", () => {
  it("bloque les tentatives de connexion répétées (429)", async () => {
    const limited = createAuth(testDb.db, { secret: SECRET, baseURL: BASE, rateLimit: true });
    const attempt = () =>
      limited.handler(
        new Request(`${BASE}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "203.0.113.7" },
          body: JSON.stringify({ email: "neo@example.com", password: "mauvais-mot-de-passe" }),
        }),
      );
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("isRateLimitEnabled", () => {
  it("active par défaut, désactivable hors production seulement", () => {
    expect(isRateLimitEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(isRateLimitEnabled({ NODE_ENV: "development", AUTH_RATE_LIMIT: "off" })).toBe(false);
    expect(isRateLimitEnabled({ NODE_ENV: "production", AUTH_RATE_LIMIT: "off" })).toBe(true);
  });
});

describe("secret", () => {
  it("refuse de démarrer en production sans secret", () => {
    expect(() => getAuthSecret({ NODE_ENV: "production" })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("refuse en production un secret trop court ou le secret de développement", () => {
    expect(() => getAuthSecret({ NODE_ENV: "production", BETTER_AUTH_SECRET: "court" })).toThrow(/BETTER_AUTH_SECRET/);
    const devSecret = getAuthSecret({ NODE_ENV: "test" });
    expect(() => getAuthSecret({ NODE_ENV: "production", BETTER_AUTH_SECRET: devSecret })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("utilise un secret de développement fixe hors production", () => {
    const secret = getAuthSecret({ NODE_ENV: "development" });
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(getAuthSecret({ NODE_ENV: "development" })).toBe(secret);
  });

  it("utilise BETTER_AUTH_SECRET s'il est défini", () => {
    const value = "s".repeat(40);
    expect(getAuthSecret({ NODE_ENV: "production", BETTER_AUTH_SECRET: value })).toBe(value);
  });
});
