import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Pyodide copié depuis node_modules (scripts/copy-pyodide.mjs).
    "public/pyodide/**",
    // Refonte : serveur Rust et interface Vite, chacun avec ses propres outils.
    "backend/**",
    "frontend/**",
  ]),
]);

export default eslintConfig;
