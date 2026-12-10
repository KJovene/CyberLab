import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { MIGRATIONS_FOLDER, resolveDatabasePath } from "./path";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

function open(file: string): { db: Db; client: Database.Database } {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const client = new Database(file);
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  client.pragma("busy_timeout = 5000");
  return { db: drizzle({ client, schema }), client };
}

/** Applique les migrations de `drizzle/` (idempotent). */
export function migrateDb(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

// Singleton conservé sur globalThis : le rechargement à chaud de `next dev` ne rouvre pas la base.
const globalForDb = globalThis as unknown as { __cyberlabDb?: Db };

/** Base de l'application (fichier désigné par `DATABASE_URL`, dossier parent créé au besoin). */
export function getDb(): Db {
  globalForDb.__cyberlabDb ??= open(resolveDatabasePath()).db;
  return globalForDb.__cyberlabDb;
}

/** Base en mémoire, migrée, pour les tests. */
export function createTestDb(): { db: Db; client: Database.Database; close(): void } {
  const { db, client } = open(":memory:");
  migrateDb(db);
  return { db, client, close: () => client.close() };
}
