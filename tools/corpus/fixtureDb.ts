/**
 * Base d'essai de la refonte : une base créée par l'application actuelle (migrations de `drizzle/`, comptes
 * de Better Auth, parties vérifiées par `saveRun`), pour prouver que les comptes existants continuent de
 * fonctionner avec le serveur Rust. Le fichier est commité et ne se modifie pas : chaque test en fait une copie.
 *
 *   npm run fixture:db     refait `backend/fixtures/legacy.db`
 */
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { SavedAction } from "@/engine/game/runActions";
import { missions } from "@/missions";
import { createAuth, type Auth } from "@/server/auth";
import { migrateDb, type Db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { clearRun, RunActionsSchema, saveRun } from "@/server/progress";
import { E2E_ONLY_SECRET } from "@/server/public-secrets";
import { replayInProcess } from "@/server/replay/replay";
import { cmd, hint, INITIATION_SOLUTION } from "@/server/testing/exampleRuns";

export const FIXTURE_DB = fileURLToPath(new URL("../../backend/fixtures/legacy.db", import.meta.url));

/** Comptes d'essai (fictifs) ; le mot de passe de Zoé change sous la normalisation NFKC (« ① » devient « 1 »). */
export const ACCOUNTS = {
  alice: { username: "Alice", email: "alice@example.test", password: "Corpus-Etape1!" },
  zoe: { username: "Zoe", email: "zoe@example.test", password: "Pâte-à-crêpes-①" },
} as const;

/** Action d'une version future du jeu, au milieu de la partie de Zoé : à conserver telle quelle. */
export const FOREIGN_ACTION: SavedAction = {
  type: "note-future",
  texte: "à relire 🔑",
  details: { ligne: 3, epingle: true, etiquettes: ["é", null] },
};

const replay = replayInProcess(missions);
const at = (iso: string) => new Date(iso);

async function signUp(auth: Auth, account: (typeof ACCOUNTS)[keyof typeof ACCOUNTS]): Promise<string> {
  const { username, email, password } = account;
  const { user } = await auth.api.signUpEmail({ body: { name: username, username, email, password } });
  return user.id;
}

/** Enregistre une partie de l'initiation comme la route `PUT /api/missions/initiation/run`. */
async function save(db: Db, userId: string, actions: SavedAction[], startedAt: Date, now: Date): Promise<void> {
  await saveRun(db, userId, "initiation", RunActionsSchema.parse(actions), now, { startedAt, replay });
}

async function fill(db: Db): Promise<void> {
  const auth = createAuth(db, { secret: E2E_ONLY_SECRET, baseURL: "http://localhost:3000", rateLimit: false });
  const alice = await signUp(auth, ACCOUNTS.alice);
  const zoe = await signUp(auth, ACCOUNTS.zoe);

  // Alice : mission réussie avec un indice (progression acquise), puis recommencée et à moitié refaite.
  await save(db, alice, [hint, ...INITIATION_SOLUTION], at("2026-12-01T18:00:00Z"), at("2026-12-01T18:20:00Z"));
  await clearRun(db, alice, "initiation");
  await save(db, alice, INITIATION_SOLUTION.slice(0, 3), at("2026-12-08T13:32:00Z"), at("2026-12-08T13:40:00Z"));

  // Zoé : partie en cours, avec une action d'un type inconnu au milieu.
  await save(
    db,
    zoe,
    [hint, cmd("cat mission.txt"), FOREIGN_ACTION, cmd("nmap 10.10.0.10")],
    at("2026-12-10T20:00:00Z"),
    at("2026-12-10T20:05:00Z"),
  );
}

/** Crée la base dans `file`, à la place de celle qui s'y trouve. */
export async function createFixtureDb(file: string): Promise<void> {
  mkdirSync(path.dirname(file), { recursive: true });
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(file + suffix, { force: true });
  const client = new Database(file);
  try {
    // Mêmes réglages que l'application (`src/server/db/client.ts`).
    client.pragma("journal_mode = WAL");
    client.pragma("foreign_keys = ON");
    const db: Db = drizzle({ client, schema });
    migrateDb(db);
    await fill(db);
    // Tout le journal WAL rejoint le fichier, qui se suffit alors à lui-même (lisible sans `-wal` ni `-shm`).
    client.pragma("wal_checkpoint(TRUNCATE)");
    client.pragma("journal_mode = DELETE");
  } finally {
    client.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createFixtureDb(FIXTURE_DB).then(
    () => console.log(`Base d'essai créée : ${FIXTURE_DB}`),
    (error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
