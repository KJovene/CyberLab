import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };
const serverAlias = {
  ...alias,
  "server-only": fileURLToPath(new URL("./src/server/testing/server-only-stub.ts", import.meta.url)),
};

/**
 * Délai par test : large, car la suite tourne aussi sur une machine chargée (plusieurs suites en parallèle) ;
 * les tests lourds du moteur sont synchrones et vitest compte leur durée réelle.
 */
const testTimeout = 30_000;

/**
 * Fichiers dont les tests ont des bornes de temps réel (`src/engine/testing/timing.ts`) : la suite par
 * défaut y vérifie des compteurs déterministes ; le projet « perf » (`npm run test:perf`) les relance avec
 * les bornes en millisecondes, sur une machine au repos.
 */
const perfFiles = [
  "src/engine/commands/awk/awk.review.test.ts",
  "src/engine/commands/awk/awk.test.ts",
  "src/engine/commands/builtins.test.ts",
  "src/engine/commands/diff.test.ts",
  "src/engine/commands/files.review.test.ts",
  "src/engine/commands/find.test.ts",
  "src/engine/commands/help.test.ts",
  "src/engine/commands/net/nmap.test.ts",
  "src/engine/commands/sed.review.test.ts",
  "src/engine/commands/sed.test.ts",
  "src/engine/commands/system.test.ts",
  "src/engine/commands/text.test.ts",
  "src/engine/commands/textutils.test.ts",
  "src/engine/commands/xargs.test.ts",
  "src/engine/game/missionRun.test.ts",
  "src/engine/shell/expand.test.ts",
  "src/engine/shell/script.test.ts",
  "src/missions/02-serveur-oublie/solution.test.ts",
  "src/server/progress.test.ts",
];

export default defineConfig(({ mode }) => ({
  test: {
    projects:
      mode === "perf"
        ? [
            {
              resolve: { alias: serverAlias },
              // Un fichier à la fois : les fichiers lancés en parallèle se ralentiraient les uns les autres.
              test: { name: "perf", environment: "node", include: perfFiles, fileParallelism: false, testTimeout: 120_000, env: { CYBERLAB_PERF: "1" } },
            },
          ]
        : [
            {
              resolve: { alias },
              test: {
                name: "engine",
                environment: "node",
                include: ["src/**/*.test.ts"],
                exclude: ["src/components/**", "src/server/**", "src/app/api/**", "node_modules/**"],
                testTimeout,
              },
            },
            {
              resolve: { alias: serverAlias },
              test: {
                name: "server",
                environment: "node",
                include: ["src/server/**/*.test.ts", "src/app/api/**/*.test.ts"],
                testTimeout,
              },
            },
            {
              // Corpus de référence et base d'essai de la refonte (`backend/` et `frontend/` ont leurs propres tests).
              resolve: { alias: serverAlias },
              test: { name: "tools", environment: "node", include: ["tools/**/*.test.ts"], testTimeout },
            },
            {
              plugins: [react()],
              resolve: { alias },
              test: {
                name: "components",
                environment: "jsdom",
                include: ["src/components/**/*.test.{ts,tsx}", "src/app/**/*.test.tsx"],
                setupFiles: ["./vitest.setup.ts"],
                testTimeout,
              },
            },
          ],
  },
}));
