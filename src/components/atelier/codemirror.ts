/**
 * Éditeur CodeMirror 6 de l'Atelier, chargé à la demande (import dynamique, navigateur seulement) :
 * thème aux couleurs du thème actif (coloration comprise), police mono 16 px (pas de zoom iOS), numéros de ligne, indentation
 * de 4 espaces, coloration Python / JavaScript, bash (mode shell de @codemirror/legacy-modes), et légère
 * (analyseurs ligne à ligne) pour le HTML et les fichiers de configuration ; texte brut sans coloration. Sous `lg` (téléphone, tablette), ou sur demande
 * (`wrap`), les longues lignes sont renvoyées à la ligne : pas de défilement horizontal du code au doigt.
 * Autocomplétion en Python, JavaScript et bash ; clavier virtuel ouvert, la ligne du curseur reste au-dessus de
 * la barre de symboles.
 */
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StateEffect, StateField } from "@codemirror/state";
import { tooltips, ViewPlugin } from "@codemirror/view";
import { completionFor } from "./completion";
import { keyboardBand, subscribeKeyboardBand } from "@/components/input/keyboard";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
} from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { FixLanguage } from "@/engine/game/missionTypes";
import type { FileLang } from "@/engine/game/runActions";
import { codeColors, colors, tint } from "@/components/ui/tokens";
import { DEFAULT_THEME, isThemeId, themes } from "@/lib/themes";

/** Langage d'un fichier ouvert dans l'éditeur : script du joueur ou fichier de la cible (correction). */
export type EditorLanguage = FileLang | FixLanguage;

/** Teintes propres à chaque thème (EDITOR_TINTS de tokens.ts, variables de globals.css) : code lisible dessus. */
const SELECTION = "var(--selection)";
const ACTIVE_LINE = "var(--ligne-active)";

const theme = EditorView.theme(
  {
    "&": { height: "100%", color: colors.papier, backgroundColor: colors.ardoise, fontSize: "16px" },
    "&.cm-focused": { outline: `2px solid ${colors.sodium}`, outlineOffset: "-2px" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.5" },
    // 16 px sur la zone éditable elle-même : iOS zoome sur un champ de moins de 16 px.
    ".cm-content": { caretColor: colors.sodium, fontSize: "16px", padding: "8px 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: colors.sodium, borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      { backgroundColor: SELECTION },
    ".cm-gutters": {
      backgroundColor: colors.ardoise,
      color: colors.brume,
      border: "none",
      borderRight: `1px solid ${colors.trait}`,
    },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 12px", minWidth: "2.5em" },
    ".cm-activeLine": { backgroundColor: ACTIVE_LINE },
    ".cm-activeLineGutter": { backgroundColor: ACTIVE_LINE, color: colors.papier },
    "&.cm-focused .cm-matchingBracket": { backgroundColor: tint("sodium", 25), outline: `1px solid ${colors.sodium}` },
    "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: tint("alerte", 30) },
  },
);

/**
 * Schéma clair ou sombre du thème actif (`data-theme` sur `<html>`) : CodeMirror s'en sert pour ses
 * styles de base (sélection native, panneaux) et l'annonce aux extensions (`EditorView.darkTheme`).
 */
function activeIsDark(): boolean {
  const id = document.documentElement.getAttribute("data-theme");
  const theme = themes.find((t) => t.id === (isThemeId(id) ? id : DEFAULT_THEME));
  return theme?.colorScheme !== "light";
}

/**
 * Coloration aux couleurs de code du thème actif (variables CSS `--color-code-*`, redéfinies par chaque
 * thème) : mots-clés, nombres et booléens, chaînes, commentaires en italique, fonctions (définitions en
 * gras), types et classes (définitions en gras). Les thèmes d'origine retrouvent leur coloration : un seul
 * accent (Sodium) pour mots-clés et nombres, Signal pour les chaînes, Brume pour les commentaires.
 */
export const codeHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: codeColors["code-mot"] },
  { tag: [t.bool, t.null, t.number, t.atom], color: codeColors["code-nombre"] },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: codeColors["code-chaine"] },
  { tag: [t.comment, t.lineComment, t.blockComment], color: codeColors["code-commentaire"], fontStyle: "italic" },
  { tag: t.function(t.definition(t.variableName)), color: codeColors["code-fonction"], fontWeight: "bold" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: codeColors["code-fonction"] },
  { tag: t.definition(t.className), color: codeColors["code-type"], fontWeight: "bold" },
  { tag: [t.className, t.typeName], color: codeColors["code-type"] },
  { tag: [t.tagName, t.heading], color: codeColors["code-mot"] },
  { tag: t.invalid, color: colors.alerte },
]);

/** HTML : commentaires, balises, valeurs d'attributs entre guillemets, entités. */
const htmlParser: StreamParser<{ comment: boolean; tag: boolean }> = {
  name: "html",
  startState: () => ({ comment: false, tag: false }),
  token(stream, state) {
    if (state.comment) {
      if (stream.skipTo("-->")) {
        stream.match("-->");
        state.comment = false;
      } else stream.skipToEnd();
      return "comment";
    }
    if (state.tag) {
      if (stream.eatSpace()) return null;
      if (stream.match("/>") || stream.eat(">")) {
        state.tag = false;
        return "tag";
      }
      if (stream.match(/^"[^"]*"?/) || stream.match(/^'[^']*'?/)) return "string";
      if (stream.match(/^[^\s=>"'/]+/)) return "attribute";
      stream.next();
      return null;
    }
    if (stream.match("<!--")) {
      state.comment = true;
      return "comment";
    }
    if (stream.match(/^<\/?[A-Za-z!][^\s>/]*/)) {
      state.tag = true;
      return "tag";
    }
    if (stream.match(/^&[#\w]+;/)) return "atom";
    stream.next();
    stream.eatWhile(/[^<&]/);
    return null;
  },
  languageData: { commentTokens: { block: { open: "<!--", close: "-->" } } },
};

/** Configuration (`clé = valeur`, `Directive valeur`, `[section]`) : commentaires `#`/`;`, sections, clés, chaînes. */
const iniParser: StreamParser<{ afterKey: boolean }> = {
  name: "ini",
  startState: () => ({ afterKey: false }),
  token(stream, state) {
    if (stream.sol()) state.afterKey = false;
    if (stream.eatSpace()) return null;
    if (!state.afterKey) {
      state.afterKey = true;
      if (stream.match(/^[#;].*/)) return "comment";
      if (stream.match(/^\[[^\]]*\]?/)) return "header";
      if (stream.match(/^[^\s=:]+/)) return "attribute";
    }
    if (stream.match(/^"[^"]*"?/)) return "string";
    stream.next();
    stream.eatWhile(/[^\s"]/);
    return null;
  },
  languageData: { commentTokens: { line: "#" } },
};

const html = StreamLanguage.define(htmlParser);
const ini = StreamLanguage.define(iniParser);
const bash = StreamLanguage.define(shell);

function languageOf(lang: EditorLanguage): Extension {
  switch (lang) {
    case "python":
      return python();
    case "js":
      return javascript();
    case "bash":
      return bash;
    case "html":
      return html;
    case "ini":
      return ini;
    case "text":
      return [];
  }
}

/**
 * Liste d'autocomplétion : uniquement les variables CSS des jetons (chaque thème les redéfinit), police
 * mono 16 px, lignes d'au moins 44 px au doigt, survol distinct de l'option choisie (Sodium).
 */
const OPTION = ".cm-tooltip.cm-tooltip-autocomplete > ul > li";
const completionTheme = EditorView.theme({
  ".cm-tooltip": {
    backgroundColor: "var(--color-ardoise)",
    color: "var(--color-papier)",
    border: "1px solid var(--color-trait)",
    borderRadius: "var(--radius-control)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-mono)",
    fontSize: "16px",
    maxHeight: "15em",
    minWidth: "12em",
    padding: "4px",
  },
  [OPTION]: {
    display: "flex",
    alignItems: "center",
    gap: "1em",
    padding: "4px 8px",
    lineHeight: "1.5",
    borderRadius: "4px",
    color: "var(--color-papier)",
  },
  [`${OPTION}:hover`]: { backgroundColor: "color-mix(in srgb, var(--color-trait) 35%, transparent)" },
  [`${OPTION}[aria-selected]`]: { backgroundColor: "var(--color-sodium)", color: "var(--color-encre)" },
  // L'option choisie se survole aussi : Sodium mêlé d'un peu d'Encre (plus sombre en thème sombre, plus clair en clair).
  [`${OPTION}[aria-selected]:hover`]: { backgroundColor: "color-mix(in srgb, var(--color-sodium) 88%, var(--color-encre))" },
  ".cm-completionLabel": { flex: "1 1 auto" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "bold" },
  ".cm-completionDetail": { marginLeft: "auto", fontStyle: "normal", fontFamily: "var(--font-sans)", fontSize: "14px", color: "var(--color-brume)" },
  [`${OPTION}[aria-selected] .cm-completionDetail`]: { color: "var(--color-encre)" },
  "@media (pointer: coarse)": { [OPTION]: { minHeight: "44px" } },
});

/** Coloration du langage et, pour Python, JavaScript et bash, autocomplétion. */
const languageSupport = (lang: EditorLanguage): Extension => [languageOf(lang), completionFor(lang)];

/**
 * Clavier virtuel ouvert (bande publiée par la barre de symboles qui flotte au-dessus) : pour l'éditeur
 * focalisé, la zone sous le haut de la barre compte comme couverte — le curseur est ramené au-dessus — et
 * le contenu reçoit autant de marge basse, pour que les dernières lignes puissent remonter jusque-là.
 */
const CONTENT_PADDING = 8;
const setKeyboardPadding = StateEffect.define<number>();
const keyboardPadding = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setKeyboardPadding)) value = e.value;
    return value;
  },
  provide: (field) =>
    EditorView.contentAttributes.compute([field], (state): Record<string, string> => {
      const padding = state.field(field);
      return padding > 0 ? { style: `padding-bottom: ${padding}px` } : {};
    }),
});

const focusedBand = (view: EditorView) => (view.hasFocus ? keyboardBand() : null);

const keyboardAvoidance: Extension = [
  keyboardPadding,
  EditorView.coveredMargins.of((view) => {
    const band = focusedBand(view);
    return band ? { top: band.visibleTop, bottom: band.barTop, elt: view.dom } : null;
  }),
  // Les listes (autocomplétion) restent dans la bande visible, au-dessus de la barre.
  tooltips({
    tooltipSpace(view) {
      const root = view.dom.ownerDocument.documentElement;
      const band = focusedBand(view);
      return { top: band?.visibleTop ?? 0, left: 0, right: root.clientWidth, bottom: band?.barTop ?? root.clientHeight };
    },
  }),
  ViewPlugin.define((view) => {
    const sync = () => {
      const band = focusedBand(view);
      const covered = band ? Math.round(view.scrollDOM.getBoundingClientRect().bottom - band.barTop) : 0;
      const padding = covered > 0 ? covered + CONTENT_PADDING : 0;
      if (padding === view.state.field(keyboardPadding)) return;
      const head = view.state.selection.main.head;
      view.dispatch({
        effects: [setKeyboardPadding.of(padding), ...(band ? [EditorView.scrollIntoView(head, { y: "nearest", yMargin: 8 })] : [])],
      });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = subscribeKeyboardBand(sync);
    return {
      // Focus perdu sans que la barre le signale : la marge disparaît (hors du cycle de mise à jour).
      update(u) {
        if (u.focusChanged) timer = setTimeout(sync);
      },
      destroy() {
        stop();
        clearTimeout(timer);
      },
    };
  }),
];

/** Même seuil que le `lg` de Tailwind (64rem) : en dessous, les lignes sont renvoyées à la ligne. */
const NARROW_QUERY = "(max-width: 63.99rem)";

export type EditorHandle = {
  view: EditorView;
  /** Détruit l'éditeur (et cesse de suivre la largeur de l'écran). */
  destroy(): void;
  setLanguage(lang: EditorLanguage): void;
  setLabel(label: string): void;
  /** Remplace tout le document (fichier rechargé) sans appeler `onChange`. */
  setDoc(doc: string): void;
};

export function createEditor(options: {
  parent: HTMLElement;
  doc: string;
  language: EditorLanguage;
  label: string;
  /** Renvoi à la ligne quelle que soit la largeur (sinon seulement sous `lg`). */
  wrap?: boolean;
  onChange: (doc: string) => void;
}): EditorHandle {
  const language = new Compartment();
  const label = new Compartment();
  const wrapping = new Compartment();
  const scheme = new Compartment();
  const narrow = typeof window.matchMedia === "function" ? window.matchMedia(NARROW_QUERY) : null;
  const wrapFor = (isNarrow: boolean): Extension => (isNarrow || options.wrap ? EditorView.lineWrapping : []);
  let silent = false;
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        EditorState.tabSize.of(4),
        indentUnit.of("    "),
        // Tab indente (ou accepte la proposition ouverte) ; Échap puis Tab sort de l'éditeur au clavier.
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        syntaxHighlighting(codeHighlight),
        theme,
        scheme.of(EditorView.darkTheme.of(activeIsDark())),
        completionTheme,
        language.of(languageSupport(options.language)),
        keyboardAvoidance,
        wrapping.of(wrapFor(narrow?.matches ?? false)),
        label.of(EditorView.contentAttributes.of({ "aria-label": options.label })),
        EditorView.contentAttributes.of({ autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !silent) options.onChange(u.state.doc.toString());
        }),
      ],
    }),
  });
  const onWidth = (e: MediaQueryListEvent) => view.dispatch({ effects: wrapping.reconfigure(wrapFor(e.matches)) });
  narrow?.addEventListener("change", onWidth);
  // Le joueur change de thème (Paramètres, thème du compte relu) : le schéma suit.
  const onTheme = new MutationObserver(() => {
    const dark = activeIsDark();
    if (view.state.facet(EditorView.darkTheme) !== dark) view.dispatch({ effects: scheme.reconfigure(EditorView.darkTheme.of(dark)) });
  });
  onTheme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return {
    view,
    destroy() {
      narrow?.removeEventListener("change", onWidth);
      onTheme.disconnect();
      view.destroy();
    },
    setLanguage(lang) {
      view.dispatch({ effects: language.reconfigure(languageSupport(lang)) });
    },
    setLabel(text) {
      view.dispatch({ effects: label.reconfigure(EditorView.contentAttributes.of({ "aria-label": text })) });
    },
    setDoc(doc) {
      silent = true;
      try {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
      } finally {
        silent = false;
      }
    },
  };
}
