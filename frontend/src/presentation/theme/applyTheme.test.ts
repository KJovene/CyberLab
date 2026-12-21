// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_THEME, THEME_IDS, THEME_STORAGE_KEY } from "@/domain/themes";
import { applyStoredTheme } from "./applyTheme";
import { palettes } from "./tokens";

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
const themeInit = new Function(read("public/theme-init.js"));
const shownTheme = () => document.documentElement.dataset.theme;
const barColor = () => document.querySelector('meta[name="theme-color"]')?.getAttribute("content");
const storing = (theme: string | null) => ({ read: (key: string) => (key === THEME_STORAGE_KEY ? theme : null), write() {}, remove() {} });

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.head.innerHTML = '<meta name="theme-color" content="">';
});

describe("applyStoredTheme", () => {
  it.each(THEME_IDS)("thème gardé %s : affiché, avec la couleur de la barre du navigateur", (theme) => {
    applyStoredTheme(storing(theme));
    expect(shownTheme()).toBe(theme);
    expect(barColor()).toBe(palettes[theme].encre);
  });

  it.each([null, "sombre"])("thème gardé %j : celui par défaut", (theme) => {
    applyStoredTheme(storing(theme));
    expect(shownTheme()).toBe(DEFAULT_THEME);
    expect(barColor()).toBe(palettes[DEFAULT_THEME].encre);
  });
});

describe("theme-init.js (avant le premier affichage)", () => {
  it.each(THEME_IDS)("pose le thème gardé %s", (theme) => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    themeInit();
    expect(shownTheme()).toBe(theme);
  });

  it("thème par défaut sans réglage, ou si le stockage est refusé", () => {
    themeInit();
    expect(shownTheme()).toBe(DEFAULT_THEME);
    delete document.documentElement.dataset.theme;
    const refused = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refusé");
    });
    themeInit();
    expect(shownTheme()).toBe(DEFAULT_THEME);
    refused.mockRestore();
  });

  it("index.html le charge avant la feuille de style et l'application, sans script en ligne", () => {
    const html = read("index.html");
    expect(html).toContain('<script src="/theme-init.js"></script>');
    expect(html.indexOf("/theme-init.js")).toBeLessThan(html.indexOf("/src/main.tsx"));
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(html).toContain(`<meta name="theme-color" content="${palettes[DEFAULT_THEME].encre}" />`);
  });
});
