import { RE2JS } from "re2js";
import { estimateRegexSize } from "./limits";

/**
 * Expressions régulières POSIX de grep, traduites pour le moteur RE2 (`re2js`, temps linéaire : aucun
 * motif ne peut figer le simulateur). BRE (défaut de grep) et ERE (`-E`) suivent la syntaxe de GNU :
 * en BRE, `\( \) \{ \} \| \+ \?` sont des opérateurs et `( ) { } | + ?` des caractères ; `*` en tête est
 * littéral ; `^`/`$` ne sont des ancres qu'en tête/fin (ou autour de `\(`, `\)`, `\|`). Dans `[…]`, la
 * barre oblique inverse est un caractère ordinaire. `\<` et `\>` deviennent `\b` (début ou fin de mot).
 * Non simulé : les références arrière (`\1`), refusées avec un message.
 */

/** Longueur maximale d'un motif. */
export const MAX_PATTERN_LENGTH = 256;
/** Taille estimée maximale de l'expression (répétitions imbriquées multipliées). */
export const MAX_REGEX_SIZE = 256;
/** Taille maximale du programme RE2 compilé (instructions). */
export const MAX_PROGRAM_SIZE = 300;

export type RegexMode = "G" | "E" | "F";

export class RegexError extends Error {}

const UNMATCHED_BRACKET = "Unmatched [, [^, [:, [., or [=";
const BACKREF = "(CyberLab) les références arrière (\\1…\\9) ne sont pas simulées";

/** `[…]` POSIX qui commence en `i` : sa traduction RE2 et l'indice qui suit `]`. */
function bracket(p: string, i: number): { re: string; next: number } {
  let k = i + 1;
  let out = "[";
  if (p[k] === "^") {
    out += "^";
    k++;
  }
  // `]` en premier est un caractère.
  if (p[k] === "]") {
    out += "\\]";
    k++;
  }
  const start = k;
  while (k < p.length && p[k] !== "]") {
    const c = p[k];
    if (c === "[" && (p[k + 1] === ":" || p[k + 1] === "=" || p[k + 1] === ".")) {
      const kind = p[k + 1];
      const end = p.indexOf(`${kind}]`, k + 2);
      if (end === -1) throw new RegexError(UNMATCHED_BRACKET);
      const name = p.slice(k + 2, end);
      if (kind === ":") out += `[:${name}:]`;
      else out += name.replace(/[\\\]\[^-]/g, (m) => `\\${m}`);
      k = end + 2;
      continue;
    }
    // Caractère ordinaire ; `\`, `[` et `]` doivent être protégés pour RE2.
    out += c === "\\" || c === "[" ? `\\${c}` : c;
    k++;
  }
  if (k >= p.length) throw new RegexError(UNMATCHED_BRACKET);
  const body = p.slice(start, k);
  // `[:space:]` hors d'une liste : l'erreur de GNU grep.
  if (/^:[a-z]+:$/.test(body) && out === `[${body}`) {
    throw new RegexError("character class syntax is [[:space:]], not [:space:]");
  }
  return { re: `${out}]`, next: k + 1 };
}

/** Échappement d'une lettre après `\` hors liste (classes de GNU : `\w \W \s \S \b \B`). */
function escaped(d: string): string {
  if ("wWsSbB".includes(d)) return `\\${d}`;
  if (d === "<" || d === ">") return "\\b";
  if (d === "`") return "\\A";
  if (d === "'") return "\\z";
  if (/[1-9]/.test(d)) throw new RegexError(BACKREF);
  return RE2JS.quote(d);
}

/** Intervalle `{n}`, `{n,}`, `{,m}`, `{n,m}` à partir du contenu entre accolades ; `null` s'il est invalide. */
function interval(body: string): string | null {
  const m = /^(\d*)(,(\d*))?$/.exec(body);
  if (!m || (m[1] === "" && m[2] === undefined)) return null;
  const lo = m[1] === "" ? "0" : m[1];
  return m[2] === undefined ? `{${lo}}` : `{${lo},${m[3]}}`;
}

/** BRE de GNU → syntaxe RE2. */
export function breToRe2(p: string): string {
  let out = "";
  // Position où `*` est littéral et `^` une ancre : début, après `\(` ou `\|`.
  let atStart = true;
  let lastStar = false;
  for (let i = 0; i < p.length; ) {
    const c = p[i];
    if (c === "\\") {
      const d = p[i + 1];
      if (d === undefined) throw new RegexError("Trailing backslash");
      i += 2;
      lastStar = false;
      if (d === "(" || d === "|") {
        out += d;
        atStart = true;
        continue;
      }
      if (d === ")") {
        out += ")";
        atStart = false;
        continue;
      }
      if (d === "{") {
        const end = p.indexOf("\\}", i);
        if (end === -1) throw new RegexError("Unmatched \\{");
        const iv = interval(p.slice(i, end));
        if (iv === null) throw new RegexError("Invalid content of \\{\\}");
        if (atStart) throw new RegexError("Invalid preceding regular expression");
        out += iv;
        i = end + 2;
        continue;
      }
      if (d === "+" || d === "?") {
        out += atStart ? `\\${d}` : d;
        atStart = false;
        continue;
      }
      out += escaped(d);
      atStart = false;
      continue;
    }
    if (c === "[") {
      const b = bracket(p, i);
      out += b.re;
      i = b.next;
      atStart = false;
      lastStar = false;
      continue;
    }
    if (c === "*") {
      if (atStart) out += "\\*";
      else if (!lastStar) out += "*";
      lastStar = !atStart;
      atStart = false;
      i++;
      continue;
    }
    lastStar = false;
    if (c === "^") {
      out += atStart ? "^" : "\\^";
      i++;
      continue;
    }
    if (c === "$") {
      const end = i === p.length - 1 || p.startsWith("\\)", i + 1) || p.startsWith("\\|", i + 1);
      out += end ? "$" : "\\$";
      atStart = false;
      i++;
      continue;
    }
    out += c === "." ? "." : RE2JS.quote(c);
    atStart = false;
    i++;
  }
  return out;
}

/** ERE de GNU → syntaxe RE2. */
export function ereToRe2(p: string): string {
  let out = "";
  let atStart = true;
  let lastStar = false;
  for (let i = 0; i < p.length; ) {
    const c = p[i];
    if (c === "\\") {
      const d = p[i + 1];
      if (d === undefined) throw new RegexError("Trailing backslash");
      out += escaped(d);
      i += 2;
      atStart = false;
      lastStar = false;
      continue;
    }
    if (c === "[") {
      const b = bracket(p, i);
      out += b.re;
      i = b.next;
      atStart = false;
      lastStar = false;
      continue;
    }
    if (c === "(" || c === "|") {
      out += c;
      atStart = true;
      lastStar = false;
      i++;
      continue;
    }
    if (c === "^") {
      out += "^";
      i++;
      continue;
    }
    if (c === "*" || c === "+" || c === "?") {
      // En tête, un opérateur de répétition est un caractère (GNU) ; `a**` vaut `a*`.
      if (atStart) out += `\\${c}`;
      else if (!(lastStar && c === "*")) out += c;
      lastStar = !atStart && c === "*";
      atStart = false;
      i++;
      continue;
    }
    lastStar = false;
    if (c === "{") {
      const end = p.indexOf("}", i);
      const iv = end === -1 ? null : interval(p.slice(i + 1, end));
      if (iv === null || atStart) {
        out += "\\{";
        i++;
      } else {
        out += iv;
        i = end + 1;
      }
      atStart = false;
      continue;
    }
    out += c === "." || c === ")" || c === "$" ? c : RE2JS.quote(c);
    atStart = false;
    i++;
  }
  return out;
}

/** Message de GNU grep pour une expression que RE2 refuse. */
function compileMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes("missing closing )")) return "Unmatched ( or \\(";
  if (msg.includes("unexpected )")) return "Unmatched ) or \\)";
  if (msg.includes("missing closing ]")) return UNMATCHED_BRACKET;
  if (msg.includes("invalid repeat count")) return "Regular expression too big";
  return "Invalid regular expression";
}

export interface GrepRegex {
  re: RE2JS;
  /** Taille du programme (coût d'une ligne : longueur × taille). */
  size: number;
  /** Groupe de la correspondance (1 avec `-w`, où le motif est entouré de non-lettres). */
  group: number;
}

export interface RegexOptions {
  mode: RegexMode;
  ignoreCase: boolean;
  word: boolean;
  line: boolean;
}

/**
 * Compile les motifs de grep (un par ligne de chaque `-e`) en une seule expression RE2 ; lève
 * `RegexError` avec le message de grep (sans le préfixe `grep: `).
 */
export function compileGrep(patterns: string[], opts: RegexOptions): GrepRegex {
  const parts: string[] = [];
  let estimate = 0;
  for (const p of patterns) {
    if (p.length > MAX_PATTERN_LENGTH) throw new RegexError(`motif trop long (${MAX_PATTERN_LENGTH} caractères au maximum dans CyberLab)`);
    const re = opts.mode === "F" ? RE2JS.quote(p) : opts.mode === "E" ? ereToRe2(p) : breToRe2(p);
    estimate += estimateRegexSize(re);
    if (estimate > MAX_REGEX_SIZE) throw new RegexError("expression régulière trop grosse (limite CyberLab)");
    parts.push(re);
  }
  let body = parts.length === 1 ? parts[0] : parts.map((x) => `(?:${x})`).join("|");
  let group = 0;
  if (opts.line) body = `^(?:${body})$`;
  else if (opts.word) {
    // Mot entier : la correspondance est entourée de non-constituants de mot (ou du bord de la ligne).
    body = `(?:^|[^\\p{L}\\p{N}_])(${body})(?:$|[^\\p{L}\\p{N}_])`;
    group = 1;
  }
  let re: RE2JS;
  try {
    // Correspondance la plus longue, comme POSIX (ce que `-o` affiche).
    re = RE2JS.compile(body, (opts.ignoreCase ? RE2JS.CASE_INSENSITIVE : 0) | RE2JS.LONGEST_MATCH);
  } catch (e) {
    throw new RegexError(compileMessage(e));
  }
  if (re.programSize() > MAX_PROGRAM_SIZE) throw new RegexError("expression régulière trop grosse (limite CyberLab)");
  return { re, size: Math.max(1, re.programSize()), group };
}
