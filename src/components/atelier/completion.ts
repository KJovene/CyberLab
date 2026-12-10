/**
 * Autocomplétion de l'éditeur (Python et JavaScript seulement) : mots-clés, fonctions natives et objets
 * courants (listes choisies pour un débutant), méthodes usuelles après un point, et noms déjà présents
 * dans le fichier (sources locales de lang-python / lang-javascript). Rien dans les chaînes ni dans les
 * commentaires ; rien pour le HTML, la configuration et le texte.
 */
import {
  acceptCompletion,
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { localCompletionSource as jsLocal } from "@codemirror/lang-javascript";
import { localCompletionSource as pyLocal } from "@codemirror/lang-python";
import { syntaxTree } from "@codemirror/language";
import { Prec, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import type { EditorLanguage } from "./codemirror";

const KEYWORD = "mot-clé";
const FUNCTION = "fonction";

const keywords = (words: string): Completion[] => words.split(" ").map((label) => ({ label, type: "keyword", detail: KEYWORD }));
const functions = (words: string, type = "function", detail = FUNCTION): Completion[] =>
  words.split(" ").map((label) => ({ label, type, detail }));
const members = (words: string): Completion[] => words.split(" ").map((label) => ({ label, type: "method" }));

const PYTHON_GLOBALS: Completion[] = [
  ...keywords(
    "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case",
  ),
  { label: "print", type: "function", detail: "affiche" },
  { label: "input", type: "function", detail: "demande une saisie" },
  { label: "len", type: "function", detail: "longueur" },
  { label: "range", type: "function", detail: "suite de nombres" },
  { label: "open", type: "function", detail: "ouvre un fichier" },
  { label: "enumerate", type: "function", detail: "indice et valeur" },
  ...functions("int str float bool list dict set tuple bytes", "class", "type"),
  ...functions(
    "abs all any bin chr dir divmod filter format hex isinstance iter map max min next ord pow repr reversed round sorted sum type zip",
  ),
  ...functions("Exception ValueError TypeError KeyError IndexError FileNotFoundError", "class", "erreur"),
];

/** Après un point : méthodes des chaînes, listes, dictionnaires et fichiers. */
const PYTHON_MEMBERS = members(
  "append extend insert pop remove sort reverse index count copy clear split join strip lstrip rstrip lower upper replace startswith endswith find format encode decode isdigit isalpha keys values items get update read readline readlines write close",
);

const JS_GLOBALS: Completion[] = [
  ...keywords(
    "async await break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null of return switch this throw true try typeof undefined var void while yield",
  ),
  { label: "console", type: "variable", detail: "objet" },
  { label: "console.log", type: "function", detail: "affiche" },
  { label: "console.error", type: "function", detail: "affiche une erreur" },
  { label: "fetch", type: "function", detail: "requête HTTP" },
  ...functions("Math JSON Object Array String Number Boolean Date Promise Map Set RegExp Error", "class", "objet"),
  ...functions("parseInt parseFloat isNaN setTimeout setInterval clearTimeout clearInterval encodeURIComponent decodeURIComponent btoa atob"),
];

/** Membres des objets globaux courants. */
const JS_OBJECT_MEMBERS: Record<string, Completion[]> = {
  console: members("log error warn info table"),
  Math: members("floor ceil round random max min abs sqrt pow trunc PI"),
  JSON: members("parse stringify"),
  Object: members("keys values entries assign freeze"),
  Array: members("from isArray of"),
  Number: members("parseInt parseFloat isInteger isNaN"),
  String: members("fromCharCode"),
  Date: members("now parse"),
  Promise: members("all race resolve reject allSettled"),
};

/** Après un point sur une autre valeur : méthodes des tableaux, chaînes et promesses. */
const JS_MEMBERS = members(
  "length push pop shift unshift map filter forEach reduce find findIndex some every includes indexOf join slice splice sort reverse concat at flat keys values entries split trim toUpperCase toLowerCase replace replaceAll startsWith endsWith padStart padEnd charAt charCodeAt repeat substring then catch finally toString",
);

/** Nœuds de l'arbre syntaxique où l'on ne propose rien (chaînes, commentaires). */
const QUIET = new Set(["String", "FormatString", "TemplateString", "Comment", "LineComment", "BlockComment"]);

function inQuietNode(context: CompletionContext): boolean {
  const start = syntaxTree(context.state).resolveInner(context.pos, -1);
  for (let node: typeof start | null = start; node; node = node.parent) {
    if (QUIET.has(node.name)) return true;
  }
  return false;
}

function curated(globals: Completion[], objectMembers: Record<string, Completion[]>, genericMembers: Completion[], word: RegExp): CompletionSource {
  const ident = new RegExp(`${word.source}$`);
  const member = new RegExp(`(${word.source})\\.(${word.source})?$`);
  return (context: CompletionContext): CompletionResult | null => {
    if (inQuietNode(context)) return null;
    const dotted = context.matchBefore(member);
    if (dotted) {
      const [, object, partial = ""] = member.exec(dotted.text) ?? [];
      return {
        from: context.pos - partial.length,
        options: objectMembers[object ?? ""] ?? genericMembers,
        validFor: ident,
      };
    }
    const typed = context.matchBefore(ident);
    if (!typed && !context.explicit) return null;
    return { from: typed?.from ?? context.pos, options: globals, validFor: ident };
  };
}

/**
 * Mot déjà complet (`pass`, `None`, `break`, un nom du fichier) : pas de liste. Sinon Entrée, en fin de
 * ligne, validerait la proposition au lieu d'aller à la ligne — et `int` deviendrait `input`.
 */
function unlessComplete(source: CompletionSource): CompletionSource {
  return async (context) => {
    const result = await source(context);
    if (!result) return null;
    const labels = new Set(result.options.map((o) => o.label));
    if (labels.has(context.state.sliceDoc(result.from, context.pos))) return null;
    const valid = result.validFor;
    return {
      ...result,
      // Une frappe qui complète le mot redemande la liste (qui se ferme alors).
      validFor: (text, from, to, state) =>
        !labels.has(text) && (valid instanceof RegExp ? valid.test(text) : valid ? valid(text, from, to, state) : false),
    };
  };
}

const pythonSource = curated(PYTHON_GLOBALS, {}, PYTHON_MEMBERS, /[A-Za-z_]\w*/);
const jsSource = curated(JS_GLOBALS, JS_OBJECT_MEMBERS, JS_MEMBERS, /[A-Za-z_$][\w$]*/);
const PYTHON_SOURCES = [pythonSource, pyLocal].map(unlessComplete);
const JS_SOURCES = [jsSource, jsLocal].map(unlessComplete);

/** Sources d'autocomplétion du langage : aucune hors Python et JavaScript. */
export function completionSources(lang: EditorLanguage): CompletionSource[] {
  if (lang === "python") return PYTHON_SOURCES;
  if (lang === "js") return JS_SOURCES;
  return [];
}

/**
 * Extension d'autocomplétion : liste ouverte à la frappe ; flèches pour choisir, Entrée ou Tab pour
 * accepter, Échap pour fermer (Tab indente quand aucune liste n'est ouverte).
 */
export function completionFor(lang: EditorLanguage): Extension {
  const sources = completionSources(lang);
  if (sources.length === 0) return [];
  return [
    autocompletion({ override: sources, icons: false, activateOnTyping: true }),
    Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
  ];
}
