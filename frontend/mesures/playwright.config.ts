/**
 * Mesures de la refonte, comparées à l'application actuelle : `npm run mesures` (environ un quart d'heure une fois tout
 * compilé), sans rien d'autre en cours sur la machine. Résultats : docs/superpowers/plans/2026-12-21-plan-10-mesures.md
 * (étape 1) et docs/superpowers/plans/2026-12-21-plan-11-mesures.md (étape 2).
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import { APPS } from "./apps.ts";

const BUILD_TIMEOUT_MS = 900_000;
const { current, next } = APPS;
const API_PORT = "4110";
const API_URL = `http://127.0.0.1:${API_PORT}`;

/** Copie neuve de la base d'essai, depuis le dossier `backend/`. */
const copyDatabase = (file: string) => `mkdir -p data && rm -f ${file}* && cp fixtures/legacy.db ${file}`;

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results/mesures",
  reporter: "list",
  workers: 1,
  timeout: 3_600_000,
  // Versions de production, sur des ports à part.
  webServer: [
    {
      command: `${copyDatabase(next.database)} && cargo run --release -p cyberlab-api`,
      cwd: "../../backend",
      url: `${API_URL}/api/health`,
      timeout: BUILD_TIMEOUT_MS,
      env: { CYBERLAB_MODE: "developpement", PORT: API_PORT, PUBLIC_URL: next.url, DATABASE_URL: `file:${next.database}` },
    },
    {
      command: `../backend/scripts/build-wasm.sh && npm run build && npm run preview -- --port ${new URL(next.url).port}`,
      cwd: "..",
      url: next.url,
      timeout: BUILD_TIMEOUT_MS,
      env: { API_URL },
    },
    {
      command: `(cd ../../backend && ${copyDatabase(current.database)}) && exec node current-app.mjs`,
      url: current.url,
      timeout: BUILD_TIMEOUT_MS,
      // Le temps de supprimer la copie temporaire.
      gracefulShutdown: { signal: "SIGTERM", timeout: 120_000 },
      env: {
        PORT: new URL(current.url).port,
        DATABASE_URL: `file:${fileURLToPath(new URL(`../../backend/${current.database}`, import.meta.url))}`,
        BETTER_AUTH_URL: current.url,
        BETTER_AUTH_SECRET: "secret-des-mesures-locales-jamais-utilise-ailleurs",
      },
    },
  ],
});
