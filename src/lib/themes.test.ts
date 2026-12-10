import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, isThemeId, THEME_IDS, themeSchema, themes } from "./themes";

describe("thèmes", () => {
  it("cinq thèmes, CyberLab par défaut", () => {
    expect(THEME_IDS).toEqual(["cyberlab", "noir", "minuit", "clair", "clair-contraste"]);
    expect(DEFAULT_THEME).toBe("cyberlab");
    expect(themes.map((t) => t.name)).toEqual(["CyberLab", "Noir absolu", "Minuit", "Clair", "Clair contrasté"]);
  });

  it("schéma de couleurs du navigateur : sombre ou clair", () => {
    expect(Object.fromEntries(themes.map((t) => [t.id, t.colorScheme]))).toEqual({
      cyberlab: "dark",
      noir: "dark",
      minuit: "dark",
      clair: "light",
      "clair-contraste": "light",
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
