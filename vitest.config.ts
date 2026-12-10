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
