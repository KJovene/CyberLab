import { defineConfig, devices } from "@playwright/test";

/** Ports réservés à ces tests : ils ne gênent ni le développement (4000, 5180), ni l'application actuelle. */
const API_PORT = "4100";
const FRONTEND_PORT = "5273";
const BASE_URL = `http://localhost:${FRONTEND_PORT}`;
const API_URL = `http://127.0.0.1:${API_PORT}`;

/** Copie de `backend/fixtures/legacy.db`, refaite à chaque lancement ; `e2e/players.ts` y ajoute ses joueurs. */
const DATABASE = "data/e2e.db";

/** La première compilation de Rust prend plusieurs minutes. */
const BUILD_TIMEOUT_MS = 600_000;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { baseURL: BASE_URL, trace: "retain-on-failure" },
  // Toujours des serveurs neufs et la version de production : celle du joueur, avec le moteur du code présent.
  webServer: [
    {
      command: `mkdir -p data && rm -f ${DATABASE}* && cp fixtures/legacy.db ${DATABASE} && cargo run -p cyberlab-api`,
      cwd: "../backend",
      url: `${API_URL}/api/health`,
      timeout: BUILD_TIMEOUT_MS,
      reuseExistingServer: false,
      env: { CYBERLAB_MODE: "developpement", PORT: API_PORT, PUBLIC_URL: BASE_URL, DATABASE_URL: `file:${DATABASE}` },
    },
    {
      command: `../backend/scripts/build-wasm.sh && npm run build && npm run preview -- --port ${FRONTEND_PORT}`,
      url: BASE_URL,
      timeout: BUILD_TIMEOUT_MS,
      reuseExistingServer: false,
      env: { API_URL },
    },
  ],
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["iPhone 14"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
  ],
});
