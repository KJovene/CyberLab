import { mkdirSync } from "node:fs";
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";
import { resolveDatabasePath } from "./src/server/db/path";

// Mêmes fichiers `.env*` que Next (DATABASE_URL).
loadEnvConfig(process.cwd());

const file = resolveDatabasePath();
if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: file },
  strict: true,
  verbose: true,
});
