/**
 * Analyse lexicale d'un programme `awk` (POSIX, avec les extensions courantes de gawk `**` et `**=`).
 * Une barre oblique commence une expression régulière là où un opérande est attendu, sinon c'est une
 * division (règle habituelle des implémentations d'awk). Les retours à la ligne sont des jetons : ils
 * terminent les instructions ; `\` en fin de ligne continue la ligne ; `#` commence un commentaire.
 */

export type TokenKind = "num" | "str" | "ere" | "name" | "funcname" | "builtin" | "kw" | "op" | "newline" | "eof";

export interface Token {
  kind: TokenKind;
  /** Texte du jeton (valeur décodée d'une chaîne, source d'une expression régulière, nom, opérateur). */
  value: string;
  /** Valeur d'un nombre. */
  num?: number;
  /** Position dans le programme (pour les messages d'erreur). */
  pos: number;
}

export const KEYWORDS = new Set([
  "BEGIN",
  "END",
  "function",
  "func",
  "getline",
  "if",
  "else",
  "while",
  "for",
  "do",
  "break",
  "continue",
  "next",
  "nextfile",
  "exit",
  "return",
  "delete",
  "in",
  "print",
  "printf",
]);

/** Fonctions prédéfinies reconnues (simulées ou refusées avec un message). */
export const BUILTINS = new Set([
  "length",
  "substr",
  "index",
  "split",
  "tolower",
  "toupper",
  "sprintf",
  "sub",
  "gsub",
  "match",
  "int",
  "sqrt",
  "exp",
  "log",
  "sin",
  "cos",
  "atan2",
  "rand",
  "srand",
  "system",
  "close",
  "fflush",
  "gensub",
  "strftime",
  "systime",
  "mktime",
  "asort",
  "asorti",
  "patsplit",
  "strtonum",
  "and",
  "or",
  "xor",
  "lshift",
  "rshift",
  "compl",
  "isarray",
  "typeof",
]);

/** Opérateurs, du plus long au plus court. */
const OPERATORS = [
  "**=",
  "&&",
  "||",
  "==",
  "<=",
  ">=",
  "!=",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "^=",
  "!~",
  ">>",
  "**",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  ";",
  ",",
  "+",
  "-",
  "*",
  "/",
  "%",
  "^",
  "!",
  ">",
  "<",
  "|",
  "?",
  ":",
  "~",
  "$",
  "=",
];

/** Longueur maximale d'une expression régulière littérale (celle des motifs de grep). */
export const MAX_REGEX_LITERAL = 256;
export const REGEX_TOO_LONG = `motif trop long (${MAX_REGEX_LITERAL} caractères au maximum dans CyberLab)`;

export class AwkSyntaxError extends Error {
  constructor(
    message: string,
    readonly pos: number,
  ) {
    super(message);
  }
}

/** Séquences d'échappement d'une chaîne d'awk (`\n`, `\t`, `\"`, `\\`, `\/`, `\ooo`…). */
export function unescapeAwk(s: string): string {
  if (!s.includes("\\")) return s;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== "\\" || i + 1 >= s.length) {
      out += c;
      continue;
    }
    const d = s[++i];
    const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", a: "\x07", "\\": "\\", '"': '"', "/": "/" };
    if (simple[d] !== undefined) out += simple[d];
    else if (/[0-7]/.test(d)) {
      let digits = d;
      while (digits.length < 3 && /[0-7]/.test(s[i + 1] ?? "")) digits += s[++i];
      out += String.fromCharCode(parseInt(digits, 8) & 0xff);
    } else out += d;
  }
  return out;
}

/** Le jeton précédent termine un opérande : une `/` qui suit est une division. */
function endsOperand(t: Token | undefined): boolean {
  if (!t) return false;
  if (t.kind === "num" || t.kind === "str" || t.kind === "ere" || t.kind === "name" || t.kind === "builtin") return true;
  return t.kind === "op" && (t.value === ")" || t.value === "]" || t.value === "$" || t.value === "++" || t.value === "--");
}

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const push = (kind: TokenKind, value: string, pos: number, num?: number) => tokens.push(num === undefined ? { kind, value, pos } : { kind, value, pos, num });
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    if (c === "\\" && src[i + 1] === "\n") {
      i += 2;
      continue;
    }
    if (c === "\\" && src[i + 1] === "\r" && src[i + 2] === "\n") {
      i += 3;
      continue;
    }
    if (c === "#") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "\n") {
      push("newline", "\n", i);
      i++;
      continue;
    }
    if (c === '"') {
      const start = i++;
      let raw = "";
      for (;;) {
        if (i >= src.length || src[i] === "\n") throw new AwkSyntaxError("unterminated string", start);
        const ch = src[i];
        if (ch === "\\" && i + 1 < src.length) {
          // `\` + fin de ligne dans une chaîne : continuation.
          if (src[i + 1] === "\n") {
            i += 2;
            continue;
          }
          raw += ch + src[i + 1];
          i += 2;
          continue;
        }
        if (ch === '"') {
          i++;
          break;
        }
        raw += ch;
        i++;
      }
      push("str", unescapeAwk(raw), start);
      continue;
    }
    if (c === "/" && !endsOperand(tokens[tokens.length - 1])) {
      const start = i++;
      let raw = "";
      // Début de la liste `[…]` en cours dans `raw` (-1 : hors liste) ; `]` juste après `[` ou `[^` est un caractère.
      let bracket = -1;
      for (;;) {
        if (i >= src.length || src[i] === "\n") throw new AwkSyntaxError("unterminated regexp", start);
        if (raw.length > MAX_REGEX_LITERAL) throw new AwkSyntaxError(REGEX_TOO_LONG, start);
        const ch = src[i];
        if (ch === "\\" && i + 1 < src.length) {
          // `\/` : une barre oblique dans l'expression.
          raw += src[i + 1] === "/" ? "/" : ch + src[i + 1];
          i += 2;
          continue;
        }
        if (bracket !== -1) {
          const first = raw.length === bracket + 1 || (raw.length === bracket + 2 && raw[bracket + 1] === "^");
          if (ch === "]" && !first) bracket = -1;
        } else if (ch === "[") bracket = raw.length;
        else if (ch === "/") {
          i++;
          break;
        }
        raw += ch;
        i++;
      }
      push("ere", raw, start);
      continue;
    }
    if (c === "0" && (src[i + 1] === "x" || src[i + 1] === "X") && /[0-9A-Fa-f]/.test(src[i + 2] ?? "")) {
      // Constante hexadécimale du programme (gawk, hors mode POSIX) ; les données restent décimales.
      const m = /^0[xX][0-9A-Fa-f]+/.exec(src.slice(i, i + 400))!;
      push("num", m[0], i, Number(m[0]));
      i += m[0].length;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 400))!;
      // Constante octale du programme (`011` = 9, gawk) ; avec un 8 ou un 9, elle reste décimale.
      const octal = /^0[0-7]+$/.test(m[0]);
      push("num", m[0], i, octal ? parseInt(m[0], 8) : Number(m[0]));
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 300))!;
      const word = m[0];
      const start = i;
      i += word.length;
      if (KEYWORDS.has(word)) push("kw", word === "func" ? "function" : word, start);
      else if (BUILTINS.has(word)) push("builtin", word, start);
      else if (src[i] === "(") push("funcname", word, start);
      else push("name", word, start);
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new AwkSyntaxError(`invalid char '${c}' in expression`, i);
    push("op", op === "**" ? "^" : op === "**=" ? "^=" : op, i);
    i += op.length;
  }
  push("eof", "", src.length);
  return tokens;
}
