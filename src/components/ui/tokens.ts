import type { ThemeId, ThemeInfo } from "@/lib/themes";

type ColorScheme = ThemeInfo["colorScheme"];

/**
 * Jetons de couleur, par rôle : `encre` fond de page, `ardoise` fond de panneau, `trait` bordures,
 * `brume` texte secondaire, `papier` texte principal, `sodium` accent et action principale (texte
 * `encre` dessus), `signal` succès, `alerte` erreur. Chaque thème redéfinit leurs valeurs, et celles des
 * couleurs de code (`codePalettes`) ; miroir de `src/app/globals.css` (vérifié par les tests, avec les
 * contrastes de chaque thème).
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
  // Thèmes inspirés de VS Code : palettes publiques de chaque thème, éclaircies (sombres) ou assombries
  // (clairs) seulement là où un contraste manquait. `encre` = barre latérale, `ardoise` = éditeur.
  // Noir pur et blanc, accent bleu de VS Code : contraste maximal.
  "pitch-black": {
    encre: "#000000",
    ardoise: "#0A0A0A",
    trait: "#808080",
    brume: "#CCCCCC",
    papier: "#FFFFFF",
    sodium: "#4FC1FF",
    signal: "#4EE89A",
    alerte: "#FF6E6E",
  },
  // One Dark (Atom) : rouge #E06C75 éclairci, bordure = commentaires d'One Dark Pro.
  "one-dark": {
    encre: "#21252B",
    ardoise: "#282C34",
    trait: "#7F848E",
    brume: "#ABB2BF",
    papier: "#D7DAE0",
    sodium: "#61AFEF",
    signal: "#98C379",
    alerte: "#E5838B",
  },
  // Dracula : accent violet, rouge #FF5555 éclairci.
  dracula: {
    encre: "#21222C",
    ardoise: "#282A36",
    trait: "#6272A4",
    brume: "#BFC3D9",
    papier: "#F8F8F2",
    sodium: "#BD93F9",
    signal: "#50FA7B",
    alerte: "#FF6F6F",
  },
  // Monokai : accent orange, rose #F92672 éclairci pour l'erreur.
  monokai: {
    encre: "#1E1F1C",
    ardoise: "#272822",
    trait: "#75715E",
    brume: "#CFCFC2",
    papier: "#F8F8F2",
    sodium: "#FD971F",
    signal: "#A6E22E",
    alerte: "#FB6299",
  },
  // Tokyo Night : bordure #565F89 éclaircie.
  "tokyo-night": {
    encre: "#16161E",
    ardoise: "#1A1B26",
    trait: "#5B6592",
    brume: "#9AA5CE",
    papier: "#C0CAF5",
    sodium: "#7AA2F7",
    signal: "#9ECE6A",
    alerte: "#F7768E",
  },
  // Nord : Polar Night (fond un ton sous nord0), Snow Storm, Frost ; rouge Aurora éclairci.
  nord: {
    encre: "#242933",
    ardoise: "#2E3440",
    trait: "#6F7D98",
    brume: "#D8DEE9",
    papier: "#ECEFF4",
    sodium: "#88C0D0",
    signal: "#A3BE8C",
    alerte: "#E8929B",
  },
  // GitHub Light : bleu, vert et rouge à peine assombris, bordure renforcée (« emphasis »).
  "github-clair": {
    encre: "#F6F8FA",
    ardoise: "#FFFFFF",
    trait: "#87919B",
    brume: "#59636E",
    papier: "#1F2328",
    sodium: "#0862CB",
    signal: "#1A7D36",
    alerte: "#C8212D",
  },
  // Solarized Light : base2/base3 en fond, base02 en texte ; accents assombris (Solarized est peu contrasté).
  "solarized-clair": {
    encre: "#EEE8D5",
    ardoise: "#FDF6E3",
    trait: "#768888",
    brume: "#4C5F65",
    papier: "#073642",
    sodium: "#1A5F8F",
    signal: "#606F00",
    alerte: "#B7211F",
  },
};

/**
 * Couleurs de la coloration syntaxique (éditeur, aperçus) : mots-clés, chaînes, nombres (et booléens),
 * commentaires, fonctions, types et classes. Lisibles sur `ardoise`, le fond de l'éditeur, et sur la ligne active (testé).
 */
export const CODE_TOKEN_NAMES = ["code-mot", "code-chaine", "code-nombre", "code-commentaire", "code-fonction", "code-type"] as const;
export type CodeTokenName = (typeof CODE_TOKEN_NAMES)[number];
export type CodePalette = Record<CodeTokenName, string>;

/** Thèmes d'origine : un seul accent (sodium) pour mots-clés et nombres, signal pour les chaînes. */
const fromPalette = (p: Palette): CodePalette => ({
  "code-mot": p.sodium,
  "code-chaine": p.signal,
  "code-nombre": p.sodium,
  "code-commentaire": p.brume,
  "code-fonction": p.papier,
  "code-type": p.papier,
});

export const codePalettes: Record<ThemeId, CodePalette> = {
  cyberlab: fromPalette(palettes.cyberlab),
  noir: fromPalette(palettes.noir),
  minuit: fromPalette(palettes.minuit),
  clair: fromPalette(palettes.clair),
  "clair-contraste": fromPalette(palettes["clair-contraste"]),
  // Coloration « Dark+ » de VS Code sur noir.
  "pitch-black": {
    "code-mot": "#C586C0",
    "code-chaine": "#CE9178",
    "code-nombre": "#B5CEA8",
    "code-commentaire": "#6A9955",
    "code-fonction": "#DCDCAA",
    "code-type": "#4EC9B0",
  },
  // Mot-clé #C678DD et commentaire #5C6370 éclaircis (lisibles sur la ligne active).
  "one-dark": {
    "code-mot": "#CB84E0",
    "code-chaine": "#98C379",
    "code-nombre": "#D19A66",
    "code-commentaire": "#9B9FA7",
    "code-fonction": "#61AFEF",
    "code-type": "#E5C07B",
  },
  // Commentaire #6272A4 éclairci.
  dracula: {
    "code-mot": "#FF79C6",
    "code-chaine": "#F1FA8C",
    "code-nombre": "#BD93F9",
    "code-commentaire": "#8F9BBE",
    "code-fonction": "#50FA7B",
    "code-type": "#8BE9FD",
  },
  // Mot-clé #F92672 et commentaire #75715E éclaircis.
  monokai: {
    "code-mot": "#FB6299",
    "code-chaine": "#E6DB74",
    "code-nombre": "#AE81FF",
    "code-commentaire": "#9C9884",
    "code-fonction": "#A6E22E",
    "code-type": "#66D9EF",
  },
  // Commentaire #565F89 éclairci.
  "tokyo-night": {
    "code-mot": "#BB9AF7",
    "code-chaine": "#9ECE6A",
    "code-nombre": "#FF9E64",
    "code-commentaire": "#828AB0",
    "code-fonction": "#7AA2F7",
    "code-type": "#2AC3DE",
  },
  // Mot-clé #81A1C1, nombre #B48EAD et commentaire #616E88 éclaircis (lisibles sur la ligne active).
  nord: {
    "code-mot": "#8DAAC7",
    "code-chaine": "#A3BE8C",
    "code-nombre": "#BF9DB8",
    "code-commentaire": "#9EA7BA",
    "code-fonction": "#88C0D0",
    "code-type": "#8FBCBB",
  },
  // Coloration de GitHub Light telle quelle.
  "github-clair": {
    "code-mot": "#CF222E",
    "code-chaine": "#0A3069",
    "code-nombre": "#0550AE",
    "code-commentaire": "#59636E",
    "code-fonction": "#8250DF",
    "code-type": "#953800",
  },
  // Teintes Solarized (vert, cyan, magenta, base1, bleu, jaune) assombries jusqu'à 4,5:1 sur la ligne active.
  "solarized-clair": {
    "code-mot": "#617000",
    "code-chaine": "#1F756E",
    "code-nombre": "#C02A73",
    "code-commentaire": "#5D6B6B",
    "code-fonction": "#1E6DA6",
    "code-type": "#856400",
  },
};

/**
 * Sélection et ligne du curseur dans l'éditeur : un jeton translucide (`alpha` en %) posé sur `ardoise`.
 * Le texte et chaque couleur de code y restent lisibles (4,5:1 sur la ligne active, 3:1 sous la
 * sélection, qui se détache du fond à 1,3:1 au moins : testé). Variables `--selection` et `--ligne-active`
 * de globals.css (miroir, testé). Thèmes d'origine : `trait` à 55 % et 16 %, comme avant ; thèmes VS Code :
 * teintes plus légères, leurs couleurs de code étant plus proches du fond.
 */
export type EditorTint = { token: TokenName; alpha: number };
export type EditorTints = { selection: EditorTint; ligneActive: EditorTint };

const tints = (selection: number, ligneActive: number): EditorTints => ({
  selection: { token: "trait", alpha: selection },
  ligneActive: { token: "trait", alpha: ligneActive },
});

export const EDITOR_TINTS: Record<ThemeId, EditorTints> = {
  cyberlab: tints(55, 16),
  noir: tints(55, 16),
  minuit: tints(55, 16),
  clair: tints(55, 16),
  "clair-contraste": tints(55, 16),
  "pitch-black": tints(45, 16),
  "one-dark": tints(40, 12),
  dracula: tints(45, 12),
  monokai: tints(45, 12),
  "tokyo-night": tints(45, 12),
  nord: tints(45, 12),
  "github-clair": tints(45, 12),
  "solarized-clair": tints(45, 12),
};

export const editorTintCss = ({ token, alpha }: EditorTint) => `color-mix(in srgb, var(--color-${token}) ${alpha}%, transparent)`;

/**
 * Couleurs sous forme de variables CSS : pour les styles posés en JavaScript (éditeur CodeMirror…),
 * elles suivent le thème actif sans rien recalculer.
 */
export const colors = Object.fromEntries(TOKEN_NAMES.map((n) => [n, `var(--color-${n})`])) as Record<TokenName, string>;

/** Couleurs de code sous forme de variables CSS (coloration de l'éditeur), comme `colors`. */
export const codeColors = Object.fromEntries(CODE_TOKEN_NAMES.map((n) => [n, `var(--color-${n})`])) as Record<
  CodeTokenName,
  string
>;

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
