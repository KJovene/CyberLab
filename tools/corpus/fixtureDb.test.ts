import { scryptSync } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "@/server/auth";
import type { Db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { getProgress, getRun } from "@/server/progress";
import { E2E_ONLY_SECRET } from "@/server/public-secrets";
import { getMission } from "@/missions";
import { ACCOUNTS, createFixtureDb, FIXTURE_DB, FOREIGN_ACTION } from "./fixtureDb";

const { alice, zoe } = ACCOUNTS;

/** Empreinte de Better Auth : `sel:clé` en hexadécimal, scrypt N=16384, r=16, p=1, 64 octets, sel sous sa forme de texte. */
function matches(password: string, stored: string): boolean {
  const [salt, key] = stored.split(":");
  return scryptSync(password, salt, 64, { N: 16384, r: 16, p: 1, maxmem: 64 * 1024 * 1024 }).toString("hex") === key;
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "cyberlab-fixture-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Contenu attendu, vérifié sur une copie : la base du dépôt n'est jamais ouverte sur place. */
async function verify(source: string) {
  // Tout tient dans un seul fichier : ni journal WAL ni mémoire partagée à côté.
  for (const suffix of ["-wal", "-shm", "-journal"]) expect(existsSync(source + suffix), suffix).toBe(false);
  const file = path.join(dir, `copie-${path.basename(source)}`);
  copyFileSync(source, file);
  const client = new Database(file);
  try {
    const db: Db = drizzle({ client, schema });
    expect(client.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(client.pragma("foreign_key_check")).toEqual([]);

    const users = client.prepare("select id, email, username, display_username as shown from user order by email").all() as { id: string; email: string; username: string; shown: string }[];
    expect(users).toMatchObject([
      { email: "alice@example.test", username: "alice", shown: "Alice" },
      { email: "zoe@example.test", username: "zoe", shown: "Zoe" },
    ]);
    const idOf = (email: string) => users.find((u) => u.email === email)!.id;

    const hashOf = (email: string) =>
      (client.prepare("select password from account where user_id = ? and provider_id = 'credential'").get(idOf(email)) as { password: string }).password;
    for (const a of [alice, zoe]) {
      expect(hashOf(a.email)).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
      expect(matches(a.password.normalize("NFKC"), hashOf(a.email))).toBe(true);
    }
    // Le mot de passe de Zoé exige la normalisation : tel quel, il ne correspond pas.
    expect(matches(zoe.password, hashOf(zoe.email))).toBe(false);

    const auth = createAuth(db, { secret: E2E_ONLY_SECRET, baseURL: "http://localhost:3000", rateLimit: false });
    for (const a of [alice, zoe]) {
      expect((await auth.api.signInEmail({ body: { email: a.email, password: a.password } })).user.email).toBe(a.email);
    }
    await expect(auth.api.signInEmail({ body: { email: alice.email, password: "mauvais-mot-de-passe" } })).rejects.toThrow();

    const runs = client.prepare("select user_id, mission_id, schema_version, done, total, captured, hints_used from mission_runs").all();
    expect(runs).toHaveLength(2);
    expect(runs).toContainEqual({ user_id: idOf(alice.email), mission_id: "initiation", schema_version: 1, done: 3, total: 5, captured: 0, hints_used: 0 });
    expect(runs).toContainEqual({ user_id: idOf(zoe.email), mission_id: "initiation", schema_version: 1, done: 2, total: 5, captured: 0, hints_used: 1 });

    const run = await getRun(db, idOf(zoe.email), "initiation");
    expect(run).toMatchObject({ readable: true });
    const actions = run?.readable ? run.actions : [];
    const at = actions.findIndex((a) => a.type === FOREIGN_ACTION.type);
    expect(actions[at]).toEqual(FOREIGN_ACTION);
    // Au milieu : des actions connues avant et après.
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(actions.length - 1);

    // Progression acquise par Alice lors d'une partie précédente, capturée avec un indice.
    const initiation = getMission("initiation")!;
    expect(getProgress(db, idOf(alice.email), initiation)).toMatchObject({ bestBaseXp: 90, pathsFound: ["commentaire-html"], fixValidated: false });
    expect(getProgress(db, idOf(zoe.email), initiation)).toBeNull();
  } finally {
    client.close();
  }
}

describe("base d'essai", () => {
  it("backend/fixtures/legacy.db : comptes, parties, progression et empreintes attendus", () => verify(FIXTURE_DB));

  it("le script refait une base équivalente, par-dessus l'ancienne", async () => {
    const file = path.join(dir, "neuve.db");
    await createFixtureDb(file);
    await createFixtureDb(file);
    await verify(file);
  });
});
