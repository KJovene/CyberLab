/**
 * Thèmes de l'interface : identifiants, noms affichés, schéma de couleurs du navigateur.
 * Module pur (client, serveur, schéma de base). Les couleurs de chaque thème sont dans
 * `src/components/ui/tokens.ts` et `src/app/globals.css` (`[data-theme="…"]` sur `<html>`).
 */
import { z } from "zod";

export const THEME_IDS = [
  "cyberlab",
  "noir",
  "minuit",
  "clair",
  "clair-contraste",
  // Inspirés de thèmes libres de VS Code (palettes publiques, ajustées pour les contrastes).
  "pitch-black",
  "one-dark",
  "dracula",
  "monokai",
  "tokyo-night",
  "nord",
  "github-clair",
  "solarized-clair",
] as const;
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
  {
    id: "pitch-black",
    name: "Pitch Black",
    description: "Noir pur, texte blanc et coloration du code façon VS Code : idéal sur écran OLED.",
    colorScheme: "dark",
  },
  { id: "one-dark", name: "One Dark", description: "Gris bleuté et couleurs douces, inspiré d'One Dark (Atom).", colorScheme: "dark" },
  { id: "dracula", name: "Dracula", description: "Violet nuit et couleurs vives, inspiré de Dracula.", colorScheme: "dark" },
  { id: "monokai", name: "Monokai", description: "Brun olive sombre et couleurs néon, inspiré de Monokai.", colorScheme: "dark" },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    description: "Bleu nuit profond et néons pastel, inspiré de Tokyo Night.",
    colorScheme: "dark",
  },
  { id: "nord", name: "Nord", description: "Gris polaire et bleus glacés, inspiré de Nord.", colorScheme: "dark" },
  {
    id: "github-clair",
    name: "GitHub clair",
    description: "Blanc net, texte anthracite et bleu GitHub, inspiré de GitHub Light.",
    colorScheme: "light",
  },
  {
    id: "solarized-clair",
    name: "Solarized clair",
    description: "Fond crème et teintes Solarized, assombries pour rester lisibles.",
    colorScheme: "light",
  },
];

export const themeSchema = z.enum(THEME_IDS);

export function isThemeId(value: unknown): value is ThemeId {
  return themeSchema.safeParse(value).success;
}
