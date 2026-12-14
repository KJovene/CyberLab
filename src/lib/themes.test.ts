import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, isThemeId, THEME_IDS, themeSchema, themes } from "./themes";

describe("thèmes", () => {
  it("treize thèmes : les cinq d'origine puis les huit inspirés de VS Code, CyberLab par défaut", () => {
    expect(THEME_IDS).toEqual([
      "cyberlab",
      "noir",
      "minuit",
      "clair",
      "clair-contraste",
      "pitch-black",
      "one-dark",
      "dracula",
      "monokai",
      "tokyo-night",
      "nord",
      "github-clair",
      "solarized-clair",
    ]);
    expect(DEFAULT_THEME).toBe("cyberlab");
    expect(themes.map((t) => t.id)).toEqual([...THEME_IDS]);
    expect(themes.map((t) => t.name)).toEqual([
      "CyberLab",
      "Noir absolu",
      "Minuit",
      "Clair",
      "Clair contrasté",
      "Pitch Black",
      "One Dark",
      "Dracula",
      "Monokai",
      "Tokyo Night",
      "Nord",
      "GitHub clair",
      "Solarized clair",
    ]);
  });

  it("chaque thème a une description en français, terminée par un point", () => {
    for (const t of themes) expect(t.description).toMatch(/^[A-ZÀ-Ý].{10,}\.$/);
    expect(new Set(themes.map((t) => t.description)).size).toBe(themes.length);
  });

  it("schéma de couleurs du navigateur : sombre ou clair", () => {
    expect(Object.fromEntries(themes.map((t) => [t.id, t.colorScheme]))).toEqual({
      cyberlab: "dark",
      noir: "dark",
      minuit: "dark",
      clair: "light",
      "clair-contraste": "light",
      "pitch-black": "dark",
      "one-dark": "dark",
      dracula: "dark",
      monokai: "dark",
      "tokyo-night": "dark",
      nord: "dark",
      "github-clair": "light",
      "solarized-clair": "light",
    });
  });

  it.each(THEME_IDS)("accepte %s", (id) => {
    expect(isThemeId(id)).toBe(true);
    expect(themeSchema.safeParse(id).success).toBe(true);
  });

  it.each([null, undefined, "", "Clair", "sombre", 1, {}, "cyberlab "])("refuse %j", (value) => {
    expect(isThemeId(value)).toBe(false);
    expect(themeSchema.safeParse(value).success).toBe(false);
  });
});
