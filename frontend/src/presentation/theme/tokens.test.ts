import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEME_IDS, themes } from "@/domain/themes";
import { blend, contrastRatio, luminance } from "./contrast";
import {
  CODE_TOKEN_NAMES,
  codeColors,
  codePalettes,
  colors,
  EDITOR_TINTS,
  editorTintCss,
  palettes,
  SCRIM,
  scrimCss,
  TOKEN_NAMES,
  type TokenName,
} from "./tokens";

describe("contrastRatio", () => {
  it("vaut 21 entre noir et blanc", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
  });
  it("vaut 1 pour deux couleurs identiques", () => {
    expect(contrastRatio("#5D7290", "#5D7290")).toBe(1);
  });
});

describe("blend", () => {
  it("compose une couleur translucide sur un fond (sRGB)", () => {
    expect(blend("#FFFFFF", "#000000", 0.5)).toBe("#808080");
    expect(blend("#F2A93B", "#17263C", 1)).toBe("#F2A93B");
    expect(blend("#F2A93B", "#17263C", 0)).toBe("#17263C");
  });
});

/**
 * Fond d'un élément : un jeton, ou un jeton translucide (`bg-sodium/15`) posé sur un autre (`ardoise`).
 * Les surfaces translucides relevées dans les composants (survols, encadrés d'indice, de périmètre, de succès).
 */
type Surface = TokenName | [tint: TokenName, alpha: number, over: TokenName];

const surfaceOf = (palette: Record<TokenName, string>, s: Surface) =>
  typeof s === "string" ? palette[s] : blend(palette[s[0]], palette[s[2]], s[1]);

const label = (s: Surface) => (typeof s === "string" ? s : `${s[0]}/${s[1] * 100} sur ${s[2]}`);

/** Texte sur fond : 4,5:1 (WCAG AA, texte courant). */
const textPairs: [TokenName, Surface][] = [
  ["papier", "encre"],
  ["papier", "ardoise"],
  ["brume", "encre"],
  ["brume", "ardoise"],
  ["sodium", "encre"],
  ["sodium", "ardoise"],
  ["signal", "encre"],
  ["signal", "ardoise"],
  ["alerte", "encre"],
  ["alerte", "ardoise"],
  // Bouton principal (texte encre sur sodium), au repos et survolé (`hover:bg-sodium/90`).
  ["encre", "sodium"],
  ["encre", ["sodium", 0.9, "encre"]],
  ["encre", ["sodium", 0.9, "ardoise"]],
  // Survols et sélection (`hover:bg-trait/20`, fichier courant `bg-trait/25`, touche pressée `bg-trait/40`).
  ["papier", ["trait", 0.2, "encre"]],
  ["brume", ["trait", 0.2, "encre"]],
  ["papier", ["trait", 0.2, "ardoise"]],
  ["brume", ["trait", 0.2, "ardoise"]],
  ["papier", ["trait", 0.25, "ardoise"]],
  ["papier", ["trait", 0.4, "encre"]],
  // Encadrés d'accent (indice, débrief, périmètre, objectif courant).
  ["papier", ["sodium", 0.1, "encre"]],
  ["papier", ["sodium", 0.1, "ardoise"]],
  ["papier", ["sodium", 0.15, "ardoise"]],
  // Encadré de succès (correction validée).
  ["signal", ["signal", 0.1, "ardoise"]],
  ["papier", ["signal", 0.1, "ardoise"]],
  ["brume", ["signal", 0.1, "ardoise"]],
  // Bouton danger survolé (`hover:bg-alerte/10` : à 15 %, le thème CyberLab tombait à 4,3:1).
  ["alerte", ["alerte", 0.1, "encre"]],
  ["alerte", ["alerte", 0.1, "ardoise"]],
];

/** Éléments non textuels (WCAG 1.4.11, 3:1) : contour de focus, barre de progression, bordures des champs. */
const uiPairs: [TokenName, Surface][] = [
  ["sodium", "encre"],
  ["sodium", "ardoise"],
  ["signal", "encre"],
  ["trait", "encre"],
  ["trait", "ardoise"],
];

describe.each(THEME_IDS)("thème %s", (id) => {
  const palette = palettes[id];
  // Coloration syntaxique : chaque couleur lisible sur le fond de l'éditeur (ardoise).
  it.each(CODE_TOKEN_NAMES)("couleur de code %s sur ardoise atteint 4,5", (nom) => {
    expect(contrastRatio(codePalettes[id][nom], palette.ardoise)).toBeGreaterThanOrEqual(4.5);
  });
  // Éditeur : ligne du curseur (4,5:1, on y tape) et sélection (3:1), teintes translucides posées sur ardoise.
  const { ligneActive, selection } = EDITOR_TINTS[id];
  const activeBg = blend(palette[ligneActive.token], palette.ardoise, ligneActive.alpha / 100);
  const selectionBg = blend(palette[selection.token], palette.ardoise, selection.alpha / 100);
  const editorText: [string, string][] = [
    ["papier", palette.papier],
    ...CODE_TOKEN_NAMES.map((n): [string, string] => [n, codePalettes[id][n]]),
  ];
  it.each(editorText)("%s sur la ligne active atteint 4,5", (_n, color) => {
    expect(contrastRatio(color, activeBg)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(editorText)("%s sur la sélection atteint 3", (_n, color) => {
    expect(contrastRatio(color, selectionBg)).toBeGreaterThanOrEqual(3);
  });
  it("la sélection se détache du fond de l'éditeur (1,3:1)", () => {
    expect(contrastRatio(selectionBg, palette.ardoise)).toBeGreaterThanOrEqual(1.3);
  });
  it.each(textPairs.map(([fg, bg]) => [fg, label(bg), bg] as const))("texte %s sur %s atteint 4,5", (fg, _l, bg) => {
    expect(contrastRatio(palette[fg], surfaceOf(palette, bg))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(uiPairs.map(([fg, bg]) => [fg, label(bg), bg] as const))("%s sur %s atteint 3", (fg, _l, bg) => {
    expect(contrastRatio(palette[fg], surfaceOf(palette, bg))).toBeGreaterThanOrEqual(3);
  });
});

/**
 * Voile sous le tiroir de navigation, composé sur le fond de page : il ne doit jamais éclaircir la page,
 * et le tiroir s'en détache nettement — par son fond en thème clair (un voile blanchâtre sur une page
 * blanche ne laissait qu'un filet), par sa bordure en thème sombre.
 */
describe.each(themes.map((t) => [t.id, t.colorScheme] as const))("voile du tiroir, thème %s (%s)", (id, scheme) => {
  const palette = palettes[id];
  const { token, alpha } = SCRIM[scheme];
  const veil = blend(palette[token], palette.encre, alpha / 100);
  it("n'éclaircit pas la page", () => {
    expect(luminance(veil)).toBeLessThanOrEqual(luminance(palette.encre));
  });
  it("le tiroir s'en détache (3:1)", () => {
    // Clair : le fond du tiroir (ardoise) ; sombre : sa bordure (trait), le fond restant proche du voile.
    const edge = scheme === "light" ? palette.ardoise : palette.trait;
    expect(contrastRatio(edge, veil)).toBeGreaterThanOrEqual(3);
  });
});

describe("jetons", () => {
  it("le thème CyberLab garde les couleurs de l'identité visuelle", () => {
    expect(palettes.cyberlab).toEqual({
      encre: "#0F1B2D",
      ardoise: "#17263C",
      trait: "#5D7290",
      brume: "#A9B7C9",
      papier: "#E8EDF3",
      sodium: "#F2A93B",
      signal: "#6CCB9F",
      alerte: "#F07167",
    });
  });
  it("les noirs et blancs annoncés par la conception", () => {
    expect(palettes.noir.encre).toBe("#000000");
    expect(palettes["clair-contraste"].encre).toBe("#FFFFFF");
    expect(palettes["clair-contraste"].papier).toBe("#000000");
  });
  it("chaque thème définit les huit jetons et les six couleurs de code", () => {
    for (const id of THEME_IDS) {
      expect(Object.keys(palettes[id]).sort()).toEqual([...TOKEN_NAMES].sort());
      expect(Object.keys(codePalettes[id]).sort()).toEqual([...CODE_TOKEN_NAMES].sort());
      for (const v of [...Object.values(palettes[id]), ...Object.values(codePalettes[id])]) expect(v).toMatch(/^#[0-9A-F]{6}$/);
    }
  });
  it("Pitch Black : fond noir pur", () => {
    expect(palettes["pitch-black"].encre).toBe("#000000");
  });
  it("les cinq thèmes d'origine gardent exactement leurs couleurs", () => {
    const { cyberlab, noir, minuit, clair } = palettes;
    expect({ cyberlab, noir, minuit, clair, "clair-contraste": palettes["clair-contraste"] }).toEqual({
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
    });
  });
  it.each(["cyberlab", "noir", "minuit", "clair", "clair-contraste"] as const)(
    "%s : les couleurs de code reproduisent la coloration d'origine",
    (id) => {
      const p = palettes[id];
      expect(codePalettes[id]).toEqual({
        "code-mot": p.sodium,
        "code-chaine": p.signal,
        "code-nombre": p.sodium,
        "code-commentaire": p.brume,
        "code-fonction": p.papier,
        "code-type": p.papier,
      });
    },
  );
  it.each(["cyberlab", "noir", "minuit", "clair", "clair-contraste"] as const)(
    "%s : sélection et ligne active de l'éditeur inchangées (trait à 55 % et 16 %)",
    (id) => {
      expect(EDITOR_TINTS[id]).toEqual({ selection: { token: "trait", alpha: 55 }, ligneActive: { token: "trait", alpha: 16 } });
    },
  );
  it("editorTintCss : jeton translucide en CSS, comme tint()", () => {
    expect(editorTintCss({ token: "trait", alpha: 55 })).toBe("color-mix(in srgb, var(--color-trait) 55%, transparent)");
  });
  it("codeColors renvoie les variables CSS des couleurs de code (suivent le thème actif)", () => {
    expect(codeColors["code-mot"]).toBe("var(--color-code-mot)");
    expect(Object.keys(codeColors).sort()).toEqual([...CODE_TOKEN_NAMES].sort());
  });
  it("colors renvoie les variables CSS (suivent le thème actif)", () => {
    expect(colors.sodium).toBe("var(--color-sodium)");
    expect(Object.keys(colors).sort()).toEqual([...TOKEN_NAMES].sort());
  });
});

describe("globals.css", () => {
  const css = readFileSync(join(process.cwd(), "src/presentation/theme/globals.css"), "utf8");
  const block = (selector: string) => {
    const start = css.indexOf(selector);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    return css.slice(start, css.indexOf("}", start));
  };

  it(":root déclare le voile du thème par défaut (sombre)", () => {
    expect(block(":root {")).toContain(`--voile: ${scrimCss("dark")};`);
  });

  it(":root déclare la sélection et la ligne active de l'éditeur du thème par défaut", () => {
    expect(block(":root {")).toContain(`--selection: ${editorTintCss(EDITOR_TINTS[DEFAULT_THEME].selection)};`);
    expect(block(":root {")).toContain(`--ligne-active: ${editorTintCss(EDITOR_TINTS[DEFAULT_THEME].ligneActive)};`);
  });

  it.each(TOKEN_NAMES)("@theme déclare --color-%s du thème par défaut", (nom) => {
    expect(block("@theme {")).toContain(`--color-${nom}: ${palettes[DEFAULT_THEME][nom]};`);
  });

  it.each(CODE_TOKEN_NAMES)("@theme déclare --color-%s du thème par défaut", (nom) => {
    expect(block("@theme {")).toContain(`--color-${nom}: ${codePalettes[DEFAULT_THEME][nom]};`);
  });

  // CyberLab aussi : un aperçu `data-theme="cyberlab"` doit retrouver ses couleurs dans une page d'un autre thème.
  it.each(themes.map((t) => [t.id, t] as const))(
    "[data-theme=%s] redéfinit les huit jetons, les couleurs de code et son schéma de couleurs",
    (id, theme) => {
      const b = block(`[data-theme="${id}"] {`);
      for (const nom of TOKEN_NAMES) expect(b).toContain(`--color-${nom}: ${palettes[id][nom]};`);
      for (const nom of CODE_TOKEN_NAMES) expect(b).toContain(`--color-${nom}: ${codePalettes[id][nom]};`);
      expect(b).toContain(`color-scheme: ${theme.colorScheme};`);
      expect(b).toContain(`--voile: ${scrimCss(theme.colorScheme)};`);
      expect(b).toContain(`--selection: ${editorTintCss(EDITOR_TINTS[id].selection)};`);
      expect(b).toContain(`--ligne-active: ${editorTintCss(EDITOR_TINTS[id].ligneActive)};`);
    },
  );
});
