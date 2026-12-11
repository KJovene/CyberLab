/**
 * Valeurs d'`awk` : nombres, textes, textes de l'entrée qui ont l'air de nombres (`StrNum`, comparés
 * comme des nombres), valeur jamais affectée (`undefined`) ; lecture des nombres en temps linéaire.
 */

/** Valeur lue de l'entrée : texte qui a l'air d'un nombre (comparé comme un nombre). */
export class StrNum {
  constructor(
    readonly s: string,
    readonly n: number,
  ) {}
}

/** `undefined` : variable jamais affectée (à la fois "" et 0). */
export type V = number | string | StrNum | undefined;
export type AwkArray = Map<string, V>;

export const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;
export const isDigit = (c: number) => c >= 48 && c <= 57;

/**
 * Nombre en tête d'un texte (`strtod` : blancs, signe, chiffres, point, exposant), sans expression
 * régulière (temps linéaire même sur 1 Mio) : sa valeur (`null` s'il n'y en a pas) et l'indice atteint
 * (le texte parcouru, compté par l'interpréteur).
 */
export function scanNumber(s: string): { n: number | null; end: number } {
  let i = 0;
  while (i < s.length && isSpace(s.charCodeAt(i))) i++;
  const start = i;
  if (s[i] === "+" || s[i] === "-") i++;
  let digits = 0;
  while (i < s.length && isDigit(s.charCodeAt(i))) {
    i++;
    digits++;
  }
  if (s[i] === ".") {
    i++;
    while (i < s.length && isDigit(s.charCodeAt(i))) {
      i++;
      digits++;
    }
  }
  if (digits === 0) return { n: null, end: i };
  if (s[i] === "e" || s[i] === "E") {
    let j = i + 1;
    if (s[j] === "+" || s[j] === "-") j++;
    if (isDigit(s.charCodeAt(j))) {
      while (j < s.length && isDigit(s.charCodeAt(j))) j++;
      i = j;
    }
  }
  return { n: Number(s.slice(start, i)), end: i };
}

/** Valeur d'un texte de l'entrée (nombre si tout le texte en est un, blancs autour permis) et texte parcouru. */
export function scanInput(s: string): { v: V; scanned: number } {
  const m = scanNumber(s);
  if (m.n === null) return { v: s, scanned: m.end };
  let i = m.end;
  while (i < s.length && isSpace(s.charCodeAt(i))) i++;
  return { v: i === s.length ? new StrNum(s, m.n) : s, scanned: i };
}

export const isNumeric = (v: V) => typeof v === "number" || v instanceof StrNum || v === undefined;

/**
 * Remplacement de `sub`/`gsub` : morceaux littéraux et `null` pour le texte trouvé (`&`) ; `\&` donne `&`,
 * `\\` donne `\`. `literal` : caractères littéraux, `uses` : nombre de `&`.
 */
export function parseRepl(repl: string): { parts: (string | null)[]; literal: number; uses: number } {
  const parts: (string | null)[] = [];
  let lit = "";
  let literal = 0;
  let uses = 0;
  for (let k = 0; k < repl.length; k++) {
    const c = repl[k];
    if (c === "\\" && (repl[k + 1] === "&" || repl[k + 1] === "\\")) lit += repl[++k];
    else if (c === "&") {
      if (lit !== "") parts.push(lit);
      literal += lit.length;
      lit = "";
      parts.push(null);
      uses++;
    } else lit += c;
  }
  if (lit !== "") parts.push(lit);
  literal += lit.length;
  return { parts, literal, uses };
}

/** Valeur numérique d'une valeur qui n'est pas un texte (les textes passent par `Interp.num`, compté). */
export function toNum(v: number | StrNum | undefined): number {
  if (typeof v === "number") return v;
  if (v === undefined) return 0;
  return v.n;
}

export function truthy(v: V): boolean {
  if (typeof v === "number") return v !== 0;
  if (v === undefined) return false;
  if (v instanceof StrNum) return v.n !== 0;
  return v !== "";
}
