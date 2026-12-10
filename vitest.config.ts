import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };
const serverAlias = {
  ...alias,
  "server-only": fileURLToPath(new URL("./src/server/testing/server-only-stub.ts", import.meta.url)),
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "engine",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/components/**", "src/server/**", "src/app/api/**", "node_modules/**"],
        },
      },
      {
        resolve: { alias: serverAlias },
        test: {
          name: "server",
          environment: "node",
          include: ["src/server/**/*.test.ts", "src/app/api/**/*.test.ts"],
          // Le rejeu des sauvegardes tourne dans un worker_threads (`src/server/replay/pool.ts`) qui hérite
          // de ces options : `tsx` y charge `worker.ts` depuis les sources (TypeScript, alias `@/`). Next
          // compile ce worker lui-même (`next dev`, `next build`).
          execArgv: ["--import", "tsx"],
        },
      },
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "components",
          environment: "jsdom",
          include: ["src/components/**/*.test.{ts,tsx}", "src/app/**/*.test.tsx"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
    ],
  },
});
