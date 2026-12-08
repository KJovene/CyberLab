import "server-only";
import { getAuthSecret } from "./auth";
import { getDb, migrateDb } from "./db/client";

/**
 * Au démarrage du serveur (`instrumentation.ts`) : en production, refuse de démarrer sans
 * `BETTER_AUTH_SECRET` valable ; applique les migrations de la base (idempotent).
 * Rien pendant `next build`.
 */
export function startServer(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    getAuthSecret();
  } catch (error) {
    console.error(`[cyberlab] ${(error as Error).message}`);
    process.exit(1);
  }
  migrateDb(getDb());
}
