import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { layers } from "./eslint/layers.js";

const BROWSER_ACCESS = ["fetch", "XMLHttpRequest", "WebAssembly", "localStorage", "sessionStorage"];
const PAGE_ACCESS = ["window", "document", "navigator", "location", "setTimeout", "setInterval", "Date", "crypto"];

/** @param {string[]} names @param {string} message @returns {import("eslint").Linter.RuleEntry} */
const forbid = (names, message) => ["error", ...names.map((name) => ({ name, message }))];

export default defineConfig([
  globalIgnores(["dist", "src/infrastructure/wasm", "src/infrastructure/wasm-testing", "src/domain/generated"]),
  js.configs.recommended,
  tseslint.configs.strict,
  reactHooks.configs.flat["recommended-latest"],
  {
    files: ["scripts/**", "public/**"],
    languageOptions: { globals: { process: "readonly", console: "readonly", URL: "readonly", document: "readonly", localStorage: "readonly" } },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { cyberlab: { rules: { layers } } },
    rules: { "cyberlab/layers": "error" },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    files: ["src/{domain,application}/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-globals": forbid([...BROWSER_ACCESS, ...PAGE_ACCESS], "Cette couche ne connaît pas le navigateur : passe par un port."),
    },
  },
  {
    files: ["src/presentation/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-globals": forbid(BROWSER_ACCESS, "L'interface passe par un cas d'usage ou un port.") },
  },
]);
