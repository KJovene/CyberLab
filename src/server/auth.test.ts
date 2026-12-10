import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "./db/client";
import { createAuth, getAuthBaseUrl, getAuthSecret, ipAddressOptions, isRateLimitEnabled } from "./auth";
import { E2E_ONLY_SECRET } from "./public-secrets";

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

describe("pseudo affiché", () => {
  it("refuse un pseudo affiché différent du pseudo", async () => {
    const err = await errorOf(
      auth.api.signUpEmail({
        body: { name: "neo", username: "neo", displayUsername: "Trinity", email: "neo@example.com", password: PASSWORD },
      }),
    );
    expect(err?.body?.code).toBe("INVALID_DISPLAY_USERNAME");
    expect(testDb.client.prepare("select count(*) n from user").get()).toEqual({ n: 0 });
  });

  it("refuse un pseudo affiché hors des règles même s'il correspond", async () => {
    const err = await errorOf(
      auth.api.signUpEmail({
        body: { name: "x", username: "neo", displayUsername: "<b>neo</b>", email: "neo@example.com", password: PASSWORD },
      }),
    );
    expect(err).not.toBeNull();
    expect(testDb.client.prepare("select count(*) n from user").get()).toEqual({ n: 0 });
  });

  it("accepte une casse différente et impose name = pseudo, sans image", async () => {
    await auth.api.signUpEmail({
      body: {
        name: "Admin officiel",
        username: "neo",
        displayUsername: "NEO",
        image: "https://evil.example/x.png",
        email: "neo@example.com",
        password: PASSWORD,
      },
    });
    const row = testDb.client.prepare("select name, image, username, display_username from user").get();
    expect(row).toEqual({ name: "NEO", image: null, username: "neo", display_username: "NEO" });
  });

  it.each(["/update-user", "/is-username-available", "/sign-in/username"])("désactive %s", async (path) => {
    const res = await auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE },
        body: JSON.stringify({ username: "neo", displayUsername: "Trinity", password: PASSWORD }),
      }),
    );
    expect(res.status).toBe(404);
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

describe("ipAddressOptions", () => {
  it("garde le comportement par défaut sans configuration", () => {
    expect(ipAddressOptions({})).toEqual({});
  });

  it("lit les en-têtes et les proxys de confiance (listes séparées par des virgules)", () => {
    expect(
      ipAddressOptions({ AUTH_IP_HEADERS: " X-Real-IP , cf-connecting-ip ,", AUTH_TRUSTED_PROXIES: "10.0.1.2, 172.18.0.0/16" }),
    ).toEqual({ ipAddressHeaders: ["x-real-ip", "cf-connecting-ip"], trustedProxies: ["10.0.1.2", "172.18.0.0/16"] });
  });

  it("refuse un proxy de confiance invalide", () => {
    expect(() => ipAddressOptions({ AUTH_TRUSTED_PROXIES: "10.0.0.0/99" })).toThrow(/AUTH_TRUSTED_PROXIES/);
    expect(() => ipAddressOptions({ AUTH_TRUSTED_PROXIES: "pas-une-ip" })).toThrow(/AUTH_TRUSTED_PROXIES/);
  });

  it("limite les tentatives par adresse lue dans l'en-tête configuré", async () => {
    const limited = createAuth(testDb.db, {
      secret: SECRET,
      baseURL: BASE,
      rateLimit: true,
      ipAddress: ipAddressOptions({ AUTH_IP_HEADERS: "x-real-ip" }),
    });
    const attempt = (realIp: string, forwarded: string) =>
      limited.handler(
        new Request(`${BASE}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE, "x-real-ip": realIp, "x-forwarded-for": forwarded },
          body: JSON.stringify({ email: "neo@example.com", password: "mauvais-mot-de-passe" }),
        }),
      );
    // Un X-Forwarded-For différent à chaque requête ne contourne plus la limite.
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await attempt("198.51.100.20", `203.0.113.${i + 50}`)).status);
    expect(statuses).toEqual([401, 401, 401, 429]);
    // Une autre adresse réelle a son propre compteur.
    expect((await attempt("198.51.100.21", "203.0.113.99")).status).toBe(401);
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

  it("refuse en production le secret des tests de bout en bout", () => {
    expect(() => getAuthSecret({ NODE_ENV: "production", BETTER_AUTH_SECRET: E2E_ONLY_SECRET })).toThrow(/tests/);
    expect(getAuthSecret({ NODE_ENV: "development", BETTER_AUTH_SECRET: E2E_ONLY_SECRET })).toBe(E2E_ONLY_SECRET);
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

describe("URL publique (BETTER_AUTH_URL)", () => {
  it.each([undefined, "", "pas une url", "http://cyberlab.example", "ftp://cyberlab.example", "http://localhost.evil.example"])(
    "refuse en production %j",
    (value) => {
      expect(() => getAuthBaseUrl({ NODE_ENV: "production", BETTER_AUTH_URL: value })).toThrow(/BETTER_AUTH_URL/);
    },
  );

  it.each([
    "https://cyberlab.example/app",
    "https://cyberlab.example/app/",
    "https://cyberlab.example//",
    "https://cyberlab.example/?x=1",
    "https://cyberlab.example?",
    "https://cyberlab.example/#haut",
    "https://cyberlab.example#",
    "https://admin:motdepasse@cyberlab.example",
  ])("refuse en production une URL qui n'est pas une origine seule : %j", (value) => {
    expect(() => getAuthBaseUrl({ NODE_ENV: "production", BETTER_AUTH_URL: value })).toThrow(
      /BETTER_AUTH_URL est invalide/,
    );
  });

  it.each([undefined, "", "   "])("distingue une URL absente (%j) d'une URL invalide", (value) => {
    let message = "";
    try {
      getAuthBaseUrl({ NODE_ENV: "production", BETTER_AUTH_URL: value });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/BETTER_AUTH_URL est absente/);
    expect(message).not.toMatch(/invalide/);
  });

  it.each(["pas une url", "http://cyberlab.example", "https://cyberlab.example/app"])(
    "signale une URL invalide (%j), pas absente, avec la valeur reçue",
    (value) => {
      let message = "";
      try {
        getAuthBaseUrl({ NODE_ENV: "production", BETTER_AUTH_URL: value });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/BETTER_AUTH_URL est invalide/);
      expect(message).not.toMatch(/absente/);
      expect(message).toContain(JSON.stringify(value));
    },
  );

  it.each(["https://cyberlab.example", "https://cyberlab.example/", "http://localhost", "http://localhost:3000"])(
    "accepte en production %j",
    (value) => {
      expect(getAuthBaseUrl({ NODE_ENV: "production", BETTER_AUTH_URL: value })).toBe(value);
    },
  );

  it("vaut http://localhost:3000 par défaut hors production", () => {
    expect(getAuthBaseUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
    expect(getAuthBaseUrl({ NODE_ENV: "development", BETTER_AUTH_URL: "http://192.168.1.10:3000" })).toBe(
      "http://192.168.1.10:3000",
    );
  });
});
