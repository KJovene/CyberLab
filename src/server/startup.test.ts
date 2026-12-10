import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { E2E_ONLY_SECRET } from "./public-secrets";

const migrateDb = vi.fn();
vi.mock("./db/client", () => ({ getDb: () => ({}), migrateDb: (db: unknown) => migrateDb(db) }));

import { productionWarnings, startServer } from "./startup";

describe("productionWarnings", () => {
  it("avertit en production si l'adresse IP des clients n'est pas configurée", () => {
    const warnings = productionWarnings({ NODE_ENV: "production" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/AUTH_IP_HEADERS/);
  });

  it.each([{ AUTH_IP_HEADERS: "x-real-ip" }, { AUTH_TRUSTED_PROXIES: "10.0.0.2" }])("se tait si configuré (%j)", (env) => {
    expect(productionWarnings({ NODE_ENV: "production", ...env })).toEqual([]);
  });

  it("se tait hors production", () => {
    expect(productionWarnings({ NODE_ENV: "development" })).toEqual([]);
  });
});

describe("startServer", () => {
  const PROD = {
    NODE_ENV: "production",
    BETTER_AUTH_SECRET: "s".repeat(40),
    BETTER_AUTH_URL: "https://cyberlab.example",
    AUTH_IP_HEADERS: "x-real-ip",
  };
  let exit: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    migrateDb.mockClear();
    exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as typeof process.exit);
    error = vi.spyOn(console, "error").mockImplementation(() => {});
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  /** Démarrage refusé : code 1, message explicite, aucune migration. */
  function expectRefused(env: Record<string, string | undefined>, message: RegExp) {
    expect(() => startServer(env)).toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(message));
    expect(migrateDb).not.toHaveBeenCalled();
  }

  it("démarre avec une configuration de production complète : migrations, aucun avertissement", () => {
    startServer(PROD);
    expect(exit).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(migrateDb).toHaveBeenCalledTimes(1);
  });

  it("accepte http://localhost (essai local de la production)", () => {
    startServer({ ...PROD, BETTER_AUTH_URL: "http://localhost:3000" });
    expect(migrateDb).toHaveBeenCalledTimes(1);
  });

  it("refuse de démarrer sans BETTER_AUTH_URL", () => {
    expectRefused({ ...PROD, BETTER_AUTH_URL: undefined }, /BETTER_AUTH_URL est absente/);
  });

  it.each(["https://cyberlab.example/cyberlab", "https://cyberlab.example/?a=1", "https://cyberlab.example/#a"])(
    "refuse de démarrer avec un chemin, des paramètres ou une ancre : BETTER_AUTH_URL=%s",
    (url) => {
      expectRefused({ ...PROD, BETTER_AUTH_URL: url }, /BETTER_AUTH_URL est invalide/);
    },
  );

  it.each(["http://cyberlab.example", "cyberlab.example"])("refuse de démarrer avec BETTER_AUTH_URL=%s", (url) => {
    expectRefused({ ...PROD, BETTER_AUTH_URL: url }, /BETTER_AUTH_URL.*https:\/\//);
  });

  it("refuse de démarrer avec le secret des tests de bout en bout", () => {
    expectRefused({ ...PROD, BETTER_AUTH_SECRET: E2E_ONLY_SECRET }, /BETTER_AUTH_SECRET/);
  });

  it("refuse de démarrer sans secret", () => {
    expectRefused({ ...PROD, BETTER_AUTH_SECRET: undefined }, /BETTER_AUTH_SECRET/);
  });

  it("refuse de démarrer avec AUTH_TRUSTED_PROXIES invalide", () => {
    expectRefused({ ...PROD, AUTH_TRUSTED_PROXIES: "pas-une-ip" }, /AUTH_TRUSTED_PROXIES/);
  });

  it("avertit sans AUTH_IP_HEADERS ni AUTH_TRUSTED_PROXIES, mais démarre", () => {
    startServer({ ...PROD, AUTH_IP_HEADERS: undefined });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/AUTH_IP_HEADERS/));
    expect(migrateDb).toHaveBeenCalledTimes(1);
  });

  it("ne vérifie rien et ne migre pas pendant next build", () => {
    startServer({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" });
    expect(exit).not.toHaveBeenCalled();
    expect(migrateDb).not.toHaveBeenCalled();
  });

  it("hors production, démarre sans secret ni URL", () => {
    startServer({ NODE_ENV: "development" });
    expect(exit).not.toHaveBeenCalled();
    expect(migrateDb).toHaveBeenCalledTimes(1);
  });
});
