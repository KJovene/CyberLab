import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("..", import.meta.url)) });

/** Règles d'architecture enfreintes par `code`, s'il était écrit dans `file`. */
async function violations(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: file });
  return (result?.messages ?? [])
    .map((message) => message.ruleId ?? message.message)
    .filter((rule) => rule === "cyberlab/layers" || rule === "no-restricted-globals" || !rule.includes("/"))
    .filter((rule) => rule !== "no-unused-vars");
}

const importing = (source: string) => `import { x } from "${source}";\nexport const y = x;\n`;

describe("couches : imports interdits", () => {
  it.each([
    ["src/domain/a.ts", "@/application/b"],
    ["src/domain/a.ts", "@/infrastructure/b"],
    ["src/domain/a.ts", "@/presentation/b"],
    ["src/domain/a.ts", "react"],
    ["src/application/a.ts", "@/infrastructure/b"],
    ["src/application/a.ts", "@/presentation/b"],
    ["src/application/a.ts", "react"],
    ["src/infrastructure/a.ts", "@/presentation/b"],
    ["src/presentation/a.tsx", "@/infrastructure/b"],
    ["src/presentation/mission/a.tsx", "../../infrastructure/wasm/engine"],
    ["src/presentation/a.tsx", "@/main"],
    ["src/presentation/a.test.tsx", "@/infrastructure/b"],
  ])("%s refuse %s", async (file, source) => {
    expect(await violations(file, importing(source))).toEqual(["cyberlab/layers"]);
  });

  it.each([
    ["import()", `export const load = () => import("@/infrastructure/wasm/engine");`],
    ["export … from", `export { x } from "@/infrastructure/b";`],
    ["export * from", `export * from "@/infrastructure/b";`],
    ["import type", `import type { X } from "@/infrastructure/b";\nexport type Y = X;`],
    ["import(…).Type", `export type Y = import("@/infrastructure/b").X;`],
  ])("la forme %s est refusée aussi", async (_form, code) => {
    expect(await violations("src/presentation/a.ts", code)).toEqual(["cyberlab/layers"]);
  });
});

describe("couches : imports permis", () => {
  it.each([
    ["src/application/a.ts", "@/domain/b"],
    ["src/application/a.ts", "./ports/b"],
    ["src/infrastructure/a.ts", "@/application/ports/b"],
    ["src/infrastructure/http/a.ts", "../wasm/engine"],
    ["src/presentation/a.tsx", "@/application/b"],
    ["src/presentation/a.tsx", "@/domain/b"],
    ["src/presentation/a.tsx", "react"],
    ["src/main.tsx", "@/infrastructure/b"],
    ["src/main.tsx", "@/presentation/b"],
  ])("%s accepte %s", async (file, source) => {
    expect(await violations(file, importing(source))).toEqual([]);
  });
});

describe("couches : accès au navigateur", () => {
  it.each([
    ["src/presentation/a.ts", `export const f = () => fetch("/api/session");`],
    ["src/presentation/a.ts", `export const f = () => localStorage.length;`],
    ["src/application/a.ts", `export const f = () => setTimeout(() => {}, 1);`],
    ["src/application/a.ts", `export const f = () => new Date();`],
    ["src/domain/a.ts", `export const f = () => document.title;`],
  ])("%s refuse %s", async (file, code) => {
    expect(await violations(file, code)).toEqual(["no-restricted-globals"]);
  });

  it("l'infrastructure y a droit", async () => {
    expect(await violations("src/infrastructure/a.ts", `export const f = () => fetch("/api/session");`)).toEqual([]);
  });
});
