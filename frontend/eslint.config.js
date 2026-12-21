import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { layers } from "./eslint/layers.js";

const BROWSER_ACCESS = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebAssembly", "localStorage", "sessionStorage", "indexedDB"];
const GLOBAL_OBJECTS = ["globalThis", "self", "global"];
const PAGE_ACCESS = ["window", "document", "navigator", "location", "setTimeout", "setInterval", "Date", "crypto"];

const USE_A_PORT = "L'interface passe par un cas d'usage ou un port.";

/** @param {string[]} names @param {string} message @returns {import("eslint").Linter.RuleEntry} */
const forbid = (names, message) => ["error", ...names.map((name) => ({ name, message }))];

export default defineConfig([
  globalIgnores(["dist", "src/infrastructure/wasm", "src/infrastructure/wasm-testing", "src/domain/generated"]),
  js.configs.recommended,
  tseslint.configs.strict,
  reactHooks.configs.flat["recommended-latest"],
  {
    files: ["scripts/**", "mesures/*.mjs", "public/**"],
    languageOptions: { globals: { process: "readonly", console: "readonly", URL: "readonly", document: "readonly", localStorage: "readonly" } },
  },
  {
    files: ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    plugins: { cyberlab: { rules: { layers } } },
    rules: { "cyberlab/layers": "error" },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    // Playwright lit les paramètres d'une fixture : `{}` quand elle n'en demande aucune.
    files: ["{e2e,mesures}/**"],
    rules: { "no-empty-pattern": ["error", { allowObjectPatternsAsParameters: true }] },
  },
  {
    files: ["src/{domain,application}/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-globals": forbid([...BROWSER_ACCESS, ...GLOBAL_OBJECTS, ...PAGE_ACCESS], "Cette couche ne connaît pas le navigateur : passe par un port."),
    },
  },
  {
    files: ["src/presentation/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-globals": forbid([...BROWSER_ACCESS, ...GLOBAL_OBJECTS], USE_A_PORT),
      "no-restricted-properties": ["error", ...BROWSER_ACCESS.map((property) => ({ object: "window", property, message: USE_A_PORT }))],
    },
  },
]);
