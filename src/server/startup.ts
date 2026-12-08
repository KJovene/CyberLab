import "server-only";
import { getAuthSecret, ipAddressOptions } from "./auth";
import { getDb, migrateDb } from "./db/client";

type Env = Partial<Record<"NODE_ENV" | "AUTH_IP_HEADERS" | "AUTH_TRUSTED_PROXIES", string>>;

/** Réglages de production manquants qui n'empêchent pas le démarrage. */
export function productionWarnings(env: Env = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const warnings: string[] = [];
  if (!env.AUTH_IP_HEADERS?.trim() && !env.AUTH_TRUSTED_PROXIES?.trim()) {
    warnings.push(
      "AUTH_IP_HEADERS / AUTH_TRUSTED_PROXIES non définis : la limitation des tentatives se fie à X-Forwarded-For " +
        "(contournable sans proxy, ou compteur partagé derrière un proxy qui ajoute à l'en-tête). " +
        "Derrière Traefik/Coolify : AUTH_IP_HEADERS=x-real-ip (voir .env.example).",
    );
  }
  return warnings;
}

/**
 * Au démarrage du serveur (`instrumentation.ts`) : en production, refuse de démarrer sans
 * `BETTER_AUTH_SECRET` valable (ni avec `AUTH_TRUSTED_PROXIES` invalide) ; signale les réglages manquants ; applique les migrations
 * de la base (idempotent). Rien pendant `next build`.
 */
export function startServer(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    getAuthSecret();
    ipAddressOptions();
  } catch (error) {
    console.error(`[cyberlab] ${(error as Error).message}`);
    process.exit(1);
  }
  for (const warning of productionWarnings()) console.warn(`[cyberlab] ${warning}`);
  migrateDb(getDb());
}
