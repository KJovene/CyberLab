import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Ruling P7-R23 : le rejeu serveur tourne avec une autre pile que le navigateur. Chaque cas est exécuté
 * dans un processus à part avec une pile minuscule (150 Ko) et avec celle du processus de rejeu
 * (3 900 Ko) : les sorties doivent être identiques (aucune récursion bornée seulement par la pile).
 */
const ROOT = resolve(__dirname, "../..");
const SCRIPT = resolve(__dirname, "testing/stackCases.ts");

function run(name: string, stackKb: number): string {
  return execFileSync(process.execPath, [`--stack-size=${stackKb}`, "--import", "tsx", SCRIPT, name], { cwd: ROOT, encoding: "utf8" });
}

describe("mêmes résultats avec une petite et une grande pile (P7-R23)", () => {
  const cases: [string, (out: string) => void][] = [
    ["awk_paren_ok", (o) => expect(o).toContain('"1\\ncode=0\\n"')],
    ["awk_paren_refused", (o) => expect(o).toContain("expression trop imbriquée")],
    ["awk_index_ok", (o) => expect(o).toContain('"\\ncode=0\\n"')],
    ["awk_index_refused", (o) => expect(o).toContain("expression trop imbriquée")],
    ["awk_call_ok", (o) => expect(o).toContain('"1\\ncode=0\\n"')],
    ["awk_call_refused", (o) => expect(o).toContain("expression trop imbriquée")],
    ["tree_walks", (o) => expect(o).toContain('"du -s /tmp","8008\\t/tmp\\n"')],
  ];
  it.each(cases)("%s", (name, check) => {
    const small = run(name, 150);
    expect(small).toBe(run(name, 3900));
    expect(small).not.toContain("erreur interne");
    check(small);
  }, 60_000);
});
