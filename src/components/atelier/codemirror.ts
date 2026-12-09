/**
 * Éditeur CodeMirror 6 de l'Atelier, chargé à la demande (import dynamique, navigateur seulement) :
 * thème aux couleurs CyberLab, police mono 16 px (pas de zoom iOS), numéros de ligne, indentation
 * de 4 espaces, coloration Python / JavaScript. Sous `lg` (téléphone, tablette), les longues lignes
 * sont renvoyées à la ligne : pas de défilement horizontal du code au doigt.
 */
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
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
import type { ScriptLang } from "@/engine/game/runActions";
import { colors } from "@/components/ui/tokens";

const SELECTION = "rgba(93, 114, 144, 0.55)"; // Trait, translucide
const ACTIVE_LINE = "rgba(93, 114, 144, 0.16)";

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
    "&.cm-focused .cm-matchingBracket": { backgroundColor: "rgba(242, 169, 59, 0.25)", outline: `1px solid ${colors.sodium}` },
    "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "rgba(240, 113, 103, 0.3)" },
  },
  { dark: true },
);

/** Coloration : un seul accent (Sodium) pour les mots-clés, Signal pour les chaînes, Brume pour les commentaires. */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: colors.sodium },
  { tag: [t.bool, t.null, t.number, t.atom], color: colors.sodium },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: colors.signal },
  { tag: [t.comment, t.lineComment, t.blockComment], color: colors.brume, fontStyle: "italic" },
  { tag: [t.function(t.definition(t.variableName)), t.definition(t.className)], color: colors.papier, fontWeight: "bold" },
  { tag: t.invalid, color: colors.alerte },
]);

const languageOf = (lang: ScriptLang): Extension => (lang === "python" ? python() : javascript());

/** Même seuil que le `lg` de Tailwind (64rem) : en dessous, les lignes sont renvoyées à la ligne. */
const NARROW_QUERY = "(max-width: 63.99rem)";

export type EditorHandle = {
  view: EditorView;
  /** Détruit l'éditeur (et cesse de suivre la largeur de l'écran). */
  destroy(): void;
  setLanguage(lang: ScriptLang): void;
  setLabel(label: string): void;
  /** Remplace tout le document (fichier rechargé) sans appeler `onChange`. */
  setDoc(doc: string): void;
};

export function createEditor(options: {
  parent: HTMLElement;
  doc: string;
  language: ScriptLang;
  label: string;
  onChange: (doc: string) => void;
}): EditorHandle {
  const language = new Compartment();
  const label = new Compartment();
  const wrapping = new Compartment();
  const narrow = typeof window.matchMedia === "function" ? window.matchMedia(NARROW_QUERY) : null;
  const wrapFor = (isNarrow: boolean): Extension => (isNarrow ? EditorView.lineWrapping : []);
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
        // Tab indente ; Échap puis Tab sort de l'éditeur au clavier (comportement de CodeMirror).
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        syntaxHighlighting(highlight),
        theme,
        language.of(languageOf(options.language)),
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
  return {
    view,
    destroy() {
      narrow?.removeEventListener("change", onWidth);
      view.destroy();
    },
    setLanguage(lang) {
      view.dispatch({ effects: language.reconfigure(languageOf(lang)) });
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
