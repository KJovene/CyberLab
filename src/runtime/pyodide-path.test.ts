import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PYODIDE_PATH, PYODIDE_VERSION } from "./pyodide-path";

describe("chemin de Pyodide", () => {
  it("suit la version installée (copiée par scripts/copy-pyodide.mjs)", () => {
    const installed = JSON.parse(readFileSync("node_modules/pyodide/package.json", "utf8")).version;
    expect(PYODIDE_VERSION).toBe(installed);
    expect(PYODIDE_PATH).toBe(`/pyodide/${installed}/`);
  });
});
