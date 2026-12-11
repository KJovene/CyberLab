import { defineConfig, devices } from "@playwright/test";
import { E2E_ONLY_SECRET } from "./src/server/public-secrets";

// E2E_PORT : plusieurs copies du dépôt (worktrees) peuvent lancer leurs tests en même temps.
const PORT = process.env.E2E_PORT ?? "3000";
const BASE_URL = `http://localhost:${PORT}`;
const E2E_DB = "./data/e2e.db";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: BASE_URL },
  webServer: {
    // Base dédiée, vidée avant chaque lancement ; secret de test (jamais utilisé hors des tests).
    command: `node e2e/reset-db.mjs ${E2E_DB} && npm run dev`,
    url: BASE_URL,
    // Toujours un serveur neuf : un serveur de dev déjà lancé utiliserait la base de développement.
    reuseExistingServer: false,
    env: {
      PORT,
      DATABASE_URL: `file:${E2E_DB}`,
      BETTER_AUTH_SECRET: E2E_ONLY_SECRET,
      BETTER_AUTH_URL: BASE_URL,
      // Un compte est créé par test depuis la même adresse : sans effet en production.
      AUTH_RATE_LIMIT: "off",
    },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["iPhone 14"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
  ],
});
