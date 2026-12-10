import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { colors } from "./tokens";

describe("contrastRatio", () => {
  it("vaut 21 entre noir et blanc", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
  });
  it("vaut 1 pour deux couleurs identiques", () => {
    expect(contrastRatio("#5D7290", "#5D7290")).toBe(1);
  });
  const paires: [keyof typeof colors, keyof typeof colors][] = [
    ["papier", "encre"],
    ["papier", "ardoise"],
    ["brume", "encre"],
    ["brume", "ardoise"],
    ["encre", "sodium"],
    ["signal", "ardoise"],
    ["alerte", "ardoise"],
    ["sodium", "ardoise"],
  ];
  it.each(paires)("%s sur %s atteint 4.5", (fg, bg) => {
    expect(contrastRatio(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

describe("globals.css", () => {
  const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
  it.each(Object.entries(colors))("déclare --color-%s", (nom, valeur) => {
    expect(css).toContain(`--color-${nom}: ${valeur};`);
  });
});
