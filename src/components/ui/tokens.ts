import type { ThemeId, ThemeInfo } from "@/lib/themes";

type ColorScheme = ThemeInfo["colorScheme"];

/**
 * Jetons de couleur, par rôle : `encre` fond de page, `ardoise` fond de panneau, `trait` bordures,
 * `brume` texte secondaire, `papier` texte principal, `sodium` accent et action principale (texte
 * `encre` dessus), `signal` succès, `alerte` erreur. Chaque thème redéfinit leurs valeurs ; miroir de
 * `src/app/globals.css` (vérifié par les tests, avec les contrastes de chaque thème).
 */
export const TOKEN_NAMES = ["encre", "ardoise", "trait", "brume", "papier", "sodium", "signal", "alerte"] as const;
export type TokenName = (typeof TOKEN_NAMES)[number];
export type Palette = Record<TokenName, string>;

export const palettes: Record<ThemeId, Palette> = {
  // Bleu nuit et lampe au sodium : l'identité d'origine.
  cyberlab: {
    encre: "#0F1B2D",
    ardoise: "#17263C",
    trait: "#5D7290",
    brume: "#A9B7C9",
    papier: "#E8EDF3",
    sodium: "#F2A93B",
    signal: "#6CCB9F",
    alerte: "#F07167",
  },
  // Noir pur, texte presque blanc, accents saturés : contraste maximal (écrans OLED, salle sombre).
  noir: {
    encre: "#000000",
    ardoise: "#0E0E0E",
    trait: "#7C7C7C",
    brume: "#C9C9C9",
    papier: "#F5F5F5",
    sodium: "#FFB020",
    signal: "#3EE6A0",
    alerte: "#FF6B5E",
  },
  // Anthracite neutre, sans bleu : plus doux, contraste moyen-fort.
  minuit: {
    encre: "#1E1F22",
    ardoise: "#28292D",
    trait: "#777A81",
    brume: "#A8ABB2",
    papier: "#DEE0E4",
    sodium: "#E3A857",
    signal: "#80C7A2",
    alerte: "#EC8B80",
  },
  // Blanc cassé froid (papier calque), texte à l'encre bleu nuit, accents assombris.
  clair: {
    encre: "#F2F4F7",
    ardoise: "#FFFFFF",
    trait: "#7B8698",
    brume: "#475569",
    papier: "#0F1B2D",
    sodium: "#8F4F00",
    signal: "#17704A",
    alerte: "#B3261E",
  },
  // Blanc, texte noir, accents très sombres : contraste maximal en clair.
  "clair-contraste": {
    encre: "#FFFFFF",
    ardoise: "#F3F4F6",
    trait: "#5B5F66",
    brume: "#2E3238",
    papier: "#000000",
    sodium: "#6B3500",
    signal: "#0B5A35",
    alerte: "#8F1A14",
  },
};

/**
 * Couleurs sous forme de variables CSS : pour les styles posés en JavaScript (éditeur CodeMirror…),
 * elles suivent le thème actif sans rien recalculer.
 */
export const colors = Object.fromEntries(TOKEN_NAMES.map((n) => [n, `var(--color-${n})`])) as Record<TokenName, string>;

/** Jeton translucide (`alpha` en %), équivalent de `bg-trait/20` en Tailwind, pour les styles en JavaScript. */
export const tint = (token: TokenName, alpha: number) => `color-mix(in srgb, var(--color-${token}) ${alpha}%, transparent)`;

/**
 * Voile posé sur la page sous le tiroir de navigation : un jeton translucide qui assombrit la page dans
 * chaque thème. `encre` en thème sombre ; en thème clair, `encre` est blanchâtre et ne détacherait pas le
 * tiroir blanc : on prend `papier` (l'encre du texte). Variable `--voile` de globals.css (miroir, testé).
 */
export const SCRIM: Record<ColorScheme, { token: TokenName; alpha: number }> = {
  dark: { token: "encre", alpha: 80 },
  light: { token: "papier", alpha: 50 },
};

export const scrimCss = (scheme: ColorScheme) =>
  `color-mix(in srgb, var(--color-${SCRIM[scheme].token}) ${SCRIM[scheme].alpha}%, transparent)`;
