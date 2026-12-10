import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(process.cwd(), "scripts", "copy-pyodide.mjs");
const FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];

/**
 * Projet minimal dans un dossier temporaire : le script, `src/runtime/pyodide-path.ts` (version attendue)
 * et un faux paquet `pyodide` (version installée). Le script est lancé dans un processus séparé.
 */
function fixture(root: string, { installed, expected }: { installed: string; expected: string }) {
  mkdirSync(join(root, "scripts"));
  copyFileSync(SCRIPT, join(root, "scripts", "copy-pyodide.mjs"));
  mkdirSync(join(root, "src", "runtime"), { recursive: true });
  writeFileSync(
    join(root, "src", "runtime", "pyodide-path.ts"),
    `export const PYODIDE_VERSION = "${expected}";\nexport const PYODIDE_PATH = \`/pyodide/\${PYODIDE_VERSION}/\`;\n`,
  );
  const pkg = join(root, "node_modules", "pyodide");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "pyodide", version: installed }));
  for (const file of FILES) writeFileSync(join(pkg, file), file);
}

function run(root: string) {
  return spawnSync(process.execPath, [join(root, "scripts", "copy-pyodide.mjs")], { cwd: root, encoding: "utf8" });
}

describe("scripts/copy-pyodide.mjs", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "cyberlab-copy-pyodide-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("copie les fichiers sous public/pyodide/<version>/ quand les versions concordent", () => {
    fixture(root, { installed: "1.2.3", expected: "1.2.3" });
    const result = run(root);
    expect(result.status).toBe(0);
    expect(readdirSync(join(root, "public", "pyodide", "1.2.3")).sort()).toEqual([...FILES].sort());
  });

  it("échoue, avec un message clair et sans rien copier, si la version installée diffère de PYODIDE_VERSION", () => {
    fixture(root, { installed: "1.2.4", expected: "1.2.3" });
    const result = run(root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/1\.2\.4/);
    expect(result.stderr).toMatch(/1\.2\.3/);
    expect(result.stderr).toMatch(/src\/runtime\/pyodide-path\.ts/);
    expect(result.stderr).toMatch(/PYODIDE_VERSION/);
    expect(existsSync(join(root, "public", "pyodide"))).toBe(false);
  });

  it("échoue si PYODIDE_VERSION est introuvable dans src/runtime/pyodide-path.ts", () => {
    fixture(root, { installed: "1.2.3", expected: "1.2.3" });
    writeFileSync(join(root, "src", "runtime", "pyodide-path.ts"), "export const AUTRE = 1;\n");
    const result = run(root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/PYODIDE_VERSION/);
  });
});
