import type { DoubleQuotedPart, ParamSegment, SubstSegment, Word, WordSegment } from "./ast";

export type Operator = ";" | ";;" | "&" | "&&" | "|" | "||" | "|&" | "(" | ")" | "\n";
export type RedirOperator = ">" | ">>" | ">|" | "<" | ">&" | "&>" | "&>>" | "<<" | "<<<" | "<&" | "<>";

export type Token =
  | { kind: "word"; word: Word }
  | { kind: "op"; op: Operator }
  /** `fd` : numéro collé devant l'opérateur (`2>`), sinon `null`. */
  | { kind: "redir"; op: RedirOperator; fd: number | null };

export type LexResult = { ok: true; tokens: Token[] } | { ok: false; error: string };

const eof = (c: string) => `bash: unexpected EOF while looking for matching \`${c}'`;

class LexError extends Error {}

const DQ_ESCAPABLE = new Set(['"', "\\", "$", "`"]);
const SPECIAL_PARAMS = /[0-9?#@*$!-]/;

/** Indice de la `)` qui ferme une `$(` ouverte juste avant `from` (guillemets et imbrication suivis). */
function matchParen(text: string, from: number): number {
  let depth = 1;
  for (let k = from; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") k++;
    else if (c === "'") {
      k = text.indexOf("'", k + 1);
      if (k === -1) return -1;
    } else if (c === '"') {
      k++;
      while (k < text.length && text[k] !== '"') k += text[k] === "\\" ? 2 : 1;
      if (k >= text.length) return -1;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return k;
  }
  return -1;
}

/** Indice du `` ` `` fermant (les `\`` intérieurs ne ferment pas). */
function matchBacktick(text: string, from: number): number {
  for (let k = from; k < text.length; k++) {
    if (text[k] === "\\") k++;
    else if (text[k] === "`") return k;
  }
  return -1;
}

/**
 * Développement qui commence par `$` à l'indice `i` : segment et indice suivant ; `null` si le `$` est
 * littéral (suivi d'une espace, d'un guillemet, de la fin…).
 */
function readDollar(text: string, i: number): { seg: ParamSegment | SubstSegment; next: number } | null {
  const c = text[i + 1];
  if (c === "{") {
    const end = text.indexOf("}", i + 2);
    if (end === -1) throw new LexError(eof("}"));
    return { seg: { kind: "param", name: text.slice(i + 2, end), braced: true }, next: end + 1 };
  }
  if (c === "(") {
    const end = matchParen(text, i + 2);
    if (end === -1) throw new LexError(eof(")"));
    return { seg: { kind: "subst", source: text.slice(i + 2, end), backtick: false }, next: end + 1 };
  }
  if (c !== undefined && /[A-Za-z_]/.test(c)) {
    let j = i + 1;
    while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
    return { seg: { kind: "param", name: text.slice(i + 1, j), braced: false }, next: j };
  }
  if (c !== undefined && SPECIAL_PARAMS.test(c)) {
    return { seg: { kind: "param", name: c, braced: false }, next: i + 2 };
  }
  return null;
}

function readBacktick(text: string, i: number): { seg: SubstSegment; next: number } {
  const end = matchBacktick(text, i + 1);
  if (end === -1) throw new LexError(eof("`"));
  return { seg: { kind: "subst", source: text.slice(i + 1, end), backtick: true }, next: end + 1 };
}

/** Contenu de `"…"` ouvert à l'indice `i`. */
function readDouble(text: string, i: number): { parts: DoubleQuotedPart[]; next: number } {
  const parts: DoubleQuotedPart[] = [];
  let lit = "";
  const flushLit = () => {
    if (lit !== "") parts.push({ kind: "literal", text: lit });
    lit = "";
  };
  let k = i + 1;
  while (k < text.length) {
    const c = text[k];
    if (c === '"') {
      flushLit();
      return { parts, next: k + 1 };
    }
    if (c === "\\" && k + 1 < text.length) {
      const n = text[k + 1];
      if (n === "\n") k += 2;
      else if (DQ_ESCAPABLE.has(n)) {
        lit += n;
        k += 2;
      } else {
        lit += c;
        k++;
      }
    } else if (c === "$") {
      const d = readDollar(text, k);
      if (d) {
        flushLit();
        parts.push(d.seg);
        k = d.next;
      } else {
        lit += c;
        k++;
      }
    } else if (c === "`") {
      const b = readBacktick(text, k);
      flushLit();
      parts.push(b.seg);
      k = b.next;
    } else {
      lit += c;
      k++;
    }
  }
  throw new LexError(eof('"'));
}

/** Découpe le texte en mots, opérateurs et redirections, comme bash (avant toute expansion). */
export function lex(text: string): LexResult {
  try {
    return { ok: true, tokens: tokenize(text) };
  } catch (e) {
    if (e instanceof LexError) return { ok: false, error: e.message };
    throw e;
  }
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let segments: WordSegment[] = [];
  let lit = "";
  let start = -1;

  const pushLit = () => {
    if (lit !== "") segments.push({ kind: "literal", text: lit });
    lit = "";
  };
  const begin = (i: number) => {
    if (start === -1) start = i;
  };
  const flush = (end: number) => {
    pushLit();
    if (start !== -1) tokens.push({ kind: "word", word: { raw: text.slice(start, end), segments } });
    segments = [];
    start = -1;
  };
  const op = (o: Operator) => tokens.push({ kind: "op", op: o });

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (c === " " || c === "\t") {
      flush(i);
      i++;
    } else if (c === "\n") {
      flush(i);
      op("\n");
      i++;
    } else if (c === "#" && start === -1) {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "\\") {
      if (n === "\n") {
        i += 2;
        continue;
      }
      begin(i);
      pushLit();
      // `\` final : gardé tel quel (bash -c 'echo a\' affiche « a\ »).
      segments.push({ kind: "escaped", text: n ?? "\\" });
      i += n === undefined ? 1 : 2;
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) throw new LexError(eof("'"));
      begin(i);
      pushLit();
      segments.push({ kind: "single", text: text.slice(i + 1, end) });
      i = end + 1;
    } else if (c === '"') {
      begin(i);
      pushLit();
      const d = readDouble(text, i);
      segments.push({ kind: "double", parts: d.parts });
      i = d.next;
    } else if (c === "$") {
      begin(i);
      const d = readDollar(text, i);
      if (d) {
        pushLit();
        segments.push(d.seg);
        i = d.next;
      } else {
        lit += c;
        i++;
      }
    } else if (c === "`") {
      begin(i);
      pushLit();
      const b = readBacktick(text, i);
      segments.push(b.seg);
      i = b.next;
    } else if (c === "<" || c === ">") {
      // Un mot fait seulement de chiffres, collé à l'opérateur, est le numéro du descripteur.
      let fd: number | null = null;
      if (start !== -1 && segments.length === 0 && /^\d+$/.test(lit)) {
        fd = Number(lit);
        lit = "";
        start = -1;
      }
      flush(i);
      const three = text.slice(i, i + 3);
      const two = text.slice(i, i + 2);
      let o: RedirOperator;
      if (three === "<<<") o = "<<<";
      else if (two === "<<" || two === "<&" || two === "<>" || two === ">>" || two === ">&" || two === ">|") o = two as RedirOperator;
      else o = c;
      tokens.push({ kind: "redir", op: o, fd });
      i += o.length;
    } else if (c === "&") {
      flush(i);
      if (n === "&") {
        op("&&");
        i += 2;
      } else if (n === ">") {
        const append = text[i + 2] === ">";
        tokens.push({ kind: "redir", op: append ? "&>>" : "&>", fd: null });
        i += append ? 3 : 2;
      } else {
        op("&");
        i++;
      }
    } else if (c === "|") {
      flush(i);
      const o = n === "|" ? "||" : n === "&" ? "|&" : "|";
      op(o);
      i += o.length;
    } else if (c === ";") {
      flush(i);
      const o = n === ";" ? ";;" : ";";
      op(o);
      i += o.length;
    } else if (c === "(" || c === ")") {
      flush(i);
      op(c);
      i++;
    } else {
      begin(i);
      lit += c;
      i++;
    }
  }
  flush(text.length);
  return tokens;
}
