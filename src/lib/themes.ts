/**
 * Thèmes de l'interface : identifiants, noms affichés, schéma de couleurs du navigateur.
 * Module pur (client, serveur, schéma de base). Les couleurs de chaque thème sont dans
 * `src/components/ui/tokens.ts` et `src/app/globals.css` (`[data-theme="…"]` sur `<html>`).
 */
import { z } from "zod";

export const THEME_IDS = ["cyberlab", "noir", "minuit", "clair", "clair-contraste"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = "cyberlab";

/** Clé du thème mis en cache dans le navigateur (`localStorage`), lue avant l'affichage. */
export const THEME_STORAGE_KEY = "cyberlab-theme";

export type ThemeInfo = { id: ThemeId; name: string; description: string; colorScheme: "dark" | "light" };

export const themes: ThemeInfo[] = [
  { id: "cyberlab", name: "CyberLab", description: "Bleu nuit et ambre, le thème d'origine.", colorScheme: "dark" },
  { id: "noir", name: "Noir absolu", description: "Fond noir, texte blanc : contraste maximal.", colorScheme: "dark" },
  { id: "minuit", name: "Minuit", description: "Gris anthracite, plus doux pour les yeux.", colorScheme: "dark" },
  { id: "clair", name: "Clair", description: "Fond blanc cassé et texte encre.", colorScheme: "light" },
  {
    id: "clair-contraste",
    name: "Clair contrasté",
    description: "Fond blanc, texte noir : contraste maximal en clair.",
    colorScheme: "light",
  },
];

export const themeSchema = z.enum(THEME_IDS);

export function isThemeId(value: unknown): value is ThemeId {
  return themeSchema.safeParse(value).success;
}
