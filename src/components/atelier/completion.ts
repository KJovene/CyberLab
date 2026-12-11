/**
 * Autocomplétion de l'éditeur (Python, JavaScript et bash) : mots-clés, fonctions natives et objets
 * courants (listes choisies pour un débutant), méthodes usuelles après un point, et noms déjà présents
 * dans le fichier (sources locales de lang-python / lang-javascript) ; en bash, les mots-clés simulés et
 * les commandes du terminal (liste fixe : aucune requête). Rien dans les chaînes ni dans les commentaires ;
 * rien pour le HTML, la configuration et le texte.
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
import { Prec, type EditorState, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { FAMILIES } from "@/engine/commands/families";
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

function quietAt(state: EditorState, pos: number, side: -1 | 1): boolean {
  const inner = syntaxTree(state).resolveInner(pos, side);
  for (let node: typeof inner | null = inner; node; node = node.parent) {
    if (QUIET.has(node.name)) return true;
  }
  return false;
}

/** À la frappe, la liste ne s'ouvre qu'à partir de 2 caractères (un nom d'une lettre n'appelle rien). */
const MIN_TYPED = 2;
/** En dessous de 3 caractères, seules les propositions qui commencent par le mot tapé (pas de `ip` → `zip`). */
const FUZZY_FROM = 3;

/** Ligne d'import (`import re`, `from os import path`) : des noms de modules, rien à proposer (`re` ≠ `return`). */
const IMPORT_LINE = /^\s*(?:import|from)\s/;

/** Le mot existe déjà ailleurs dans le code (hors chaînes et commentaires) : c'est un nom du joueur. */
function elsewhereInDoc(state: EditorState, word: string, at: number, token: RegExp): boolean {
  const text = state.doc.toString();
  for (const match of text.matchAll(token)) {
    if (match[0] === word && match.index !== at && !quietAt(state, match.index, 1)) return true;
  }
  return false;
}

type Language = {
  globals: Completion[];
  objectMembers: Record<string, Completion[]>;
  genericMembers: Completion[];
  /** Noms déjà définis dans le fichier (source locale de lang-python / lang-javascript). */
  local: CompletionSource;
  word: RegExp;
};

/**
 * Une seule source par langage, qui décide une fois pour toutes les propositions : un mot déjà complet
 * (mot-clé, fonction, nom déjà présent ailleurs dans le fichier) n'ouvre aucune liste. Sinon Entrée, en
 * fin de ligne, validerait une proposition au lieu d'aller à la ligne — `t = t + i` deviendrait
 * `t = t + if`, `int` deviendrait `input`. Pas de `validFor` : chaque frappe redemande la liste, qui
 * reste inactive (Entrée va à la ligne) tant que la réponse n'est pas revenue.
 */
function languageSource({ globals, objectMembers, genericMembers, local, word }: Language): CompletionSource {
  const ident = new RegExp(`${word.source}$`);
  const objectBeforeDot = new RegExp(`(${word.source})\\.$`);
  const token = new RegExp(word.source, "g");
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    if (quietAt(context.state, context.pos, -1)) return null;
    const typed = context.matchBefore(ident);
    const text = typed?.text ?? "";
    const from = typed?.from ?? context.pos;
    if (!context.explicit && text.length < MIN_TYPED) return null;
    const line = context.state.doc.lineAt(from);
    if (IMPORT_LINE.test(context.state.sliceDoc(line.from, from))) return null;

    let options: Completion[];
    if (context.state.sliceDoc(from - 1, from) === ".") {
      const object = objectBeforeDot.exec(context.state.sliceDoc(Math.max(0, from - 64), from))?.[1];
      options = (object && objectMembers[object]) || genericMembers;
    } else {
      const names = await local(context);
      options = [...globals, ...(names && names.from === from ? names.options : [])];
    }

    if (text && (options.some((o) => o.label === text) || elsewhereInDoc(context.state, text, from, token))) return null;
    if (text.length < FUZZY_FROM) {
      const prefix = text.toLowerCase();
      options = options.filter((o) => o.label.toLowerCase().startsWith(prefix));
    }
    return options.length > 0 ? { from, options } : null;
  };
}

const PYTHON_SOURCE = languageSource({
  globals: PYTHON_GLOBALS,
  objectMembers: {},
  genericMembers: PYTHON_MEMBERS,
  local: pyLocal,
  word: /[A-Za-z_]\w*/,
});
const JS_SOURCE = languageSource({
  globals: JS_GLOBALS,
  objectMembers: JS_OBJECT_MEMBERS,
  genericMembers: JS_MEMBERS,
  local: jsLocal,
  word: /[A-Za-z_$][\w$]*/,
});

/** Bash : mots-clés de la boucle for (seule structure simulée) et commandes du terminal, par famille. */
const BASH_GLOBALS: Completion[] = [
  ...keywords("for in do done"),
  ...FAMILIES.flatMap((f) =>
    f.names.filter((n) => /^[a-z]/.test(n) && n !== "for").map((label) => ({ label, type: "function", detail: f.title.toLowerCase() })),
  ),
];

/** Le curseur est dans une chaîne (`'…'`, `"…"`) ou un commentaire (`#` hors guillemets) de sa ligne. */
function quietBash(before: string): boolean {
  let quote: string | null = null;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === "\\") i++;
    else if (c === "'" || c === '"') quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(before[i - 1]))) return true;
  }
  return quote !== null;
}

const BASH_SOURCE: CompletionSource = (context: CompletionContext): CompletionResult | null => {
  const typed = context.matchBefore(/[A-Za-z_][\w-]*$/);
  const text = typed?.text ?? "";
  const from = typed?.from ?? context.pos;
  if (!context.explicit && text.length < MIN_TYPED) return null;
  const line = context.state.doc.lineAt(from);
  const before = context.state.sliceDoc(line.from, from);
  // Variable (`$HO`) : pas une commande.
  if (quietBash(before) || before.endsWith("$") || before.endsWith("${")) return null;
  if (text && BASH_GLOBALS.some((o) => o.label === text)) return null;
  const prefix = text.toLowerCase();
  const options = text.length < FUZZY_FROM ? BASH_GLOBALS.filter((o) => o.label.startsWith(prefix)) : BASH_GLOBALS;
  return options.length > 0 ? { from, options } : null;
};

/** Source d'autocomplétion du langage : aucune pour le HTML, la configuration et le texte. */
export function completionSources(lang: EditorLanguage): CompletionSource[] {
  if (lang === "python") return [PYTHON_SOURCE];
  if (lang === "js") return [JS_SOURCE];
  if (lang === "bash") return [BASH_SOURCE];
  return [];
}

/**
 * Extension d'autocomplétion : liste ouverte à la frappe (dès 2 caractères) ; flèches pour choisir, Entrée ou Tab pour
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
