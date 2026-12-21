import type { PreferenceStore } from "@/application/ports/PreferenceStore";
import { DEFAULT_THEME, isThemeId, THEME_STORAGE_KEY } from "@/domain/themes";
import { palettes } from "./tokens";

/**
 * Affiche le thème gardé par ce navigateur, sinon celui par défaut. `public/theme-init.js` l'a déjà posé avant le
 * premier affichage ; ici, un thème inconnu est écarté et la barre du navigateur prend sa couleur.
 */
export function applyStoredTheme(preferences: PreferenceStore): void {
  const stored = preferences.read(THEME_STORAGE_KEY);
  const theme = isThemeId(stored) ? stored : DEFAULT_THEME;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", palettes[theme].encre);
}
