import type { DoubleQuotedPart, ParamSegment, SubstSegment, Word, WordSegment } from "./ast";
import { decodeEscapes } from "./escapes";
import { limitMessage } from "./limits";

export type Operator = ";" | ";;" | "&" | "&&" | "|" | "||" | "|&" | "(" | ")" | "\n";
export type RedirOperator = ">" | ">>" | ">|" | "<" | ">&" | "&>" | "&>>" | "<<" | "<<<" | "<&" | "<>";

/** `line` : numéro (à partir de 1) de la ligne du texte où commence le jeton. */
export type Token = (
  | { kind: "word"; word: Word }
  | { kind: "op"; op: Operator }
  /** `fd` : numéro collé devant l'opérateur (`2>`), sinon `null`. */
  | { kind: "redir"; op: RedirOperator; fd: number | null }
) & { line: number };

/**
 * Échec : `tokens`, jetons complets qui précèdent le mot fautif (un script exécute les lignes d'avant),
 * `line`, ligne où commence ce mot.
 */
export type LexResult = { ok: true; tokens: Token[] } | { ok: false; error: string; tokens: Token[]; line: number };

const eof = (c: string) => `bash: unexpected EOF while looking for matching \`${c}'`;

class LexError extends Error {}

const DQ_ESCAPABLE = new Set(['"', "\\", "$", "`"]);
const SPECIAL_PARAMS = /[0-9?#@*$!-]/;

/** Imbrication maximale de guillemets et de substitutions lue par l'analyse (pile JavaScript bornée). */
const MAX_NESTING = 64;

function nested(depth: number): void {
  if (depth > MAX_NESTING) throw new LexError(limitMessage("niveau d'imbrication des guillemets et substitutions", MAX_NESTING));
}

/** Indice qui suit le `"` fermant d'un `"…"` ouvert à l'indice `i` (substitutions intérieures suivies), ou -1. */
function skipDouble(text: string, i: number, depth: number): number {
  nested(depth);
  for (let k = i + 1; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") k++;
    else if (c === '"') return k + 1;
    else if (c === "`") {
      k = matchBacktick(text, k + 1);
      if (k === -1) return -1;
    } else if (c === "$" && (text[k + 1] === "(" || text[k + 1] === "{")) {
      k = text[k + 1] === "(" ? matchParen(text, k + 2, depth + 1) : matchBrace(text, k + 2, depth + 1, true);
      if (k === -1) return -1;
    }
  }
  return -1;
}

/** Indice de la `)` qui ferme une `$(` ouverte juste avant `from` (guillemets et imbrication suivis), ou -1. */
function matchParen(text: string, from: number, depth = 0): number {
  nested(depth);
  let open = 1;
  for (let k = from; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") k++;
    else if (c === "'") {
      k = text.indexOf("'", k + 1);
      if (k === -1) return -1;
    } else if (c === '"') {
      k = skipDouble(text, k, depth + 1) - 1;
      if (k === -2) return -1;
    } else if (c === "`") {
      k = matchBacktick(text, k + 1);
      if (k === -1) return -1;
    } else if (c === "$" && text[k + 1] === "{") {
      k = matchBrace(text, k + 2, depth + 1, false);
      if (k === -1) return -1;
    } else if (c === "(") open++;
    else if (c === ")" && --open === 0) return k;
  }
  return -1;
}

/**
 * Indice de la `}` qui ferme un `${` ouvert juste avant `from` (accolades, guillemets et substitutions
 * suivis), ou -1. Entre guillemets doubles (`inDouble`), l'apostrophe est un caractère ordinaire.
 */
function matchBrace(text: string, from: number, depth: number, inDouble: boolean): number {
  nested(depth);
  let open = 1;
  for (let k = from; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") k++;
    else if (c === "'" && !inDouble) {
      k = text.indexOf("'", k + 1);
      if (k === -1) return -1;
    } else if (c === '"') {
      k = skipDouble(text, k, depth + 1) - 1;
      if (k === -2) return -1;
    } else if (c === "`") {
      k = matchBacktick(text, k + 1);
      if (k === -1) return -1;
    } else if (c === "$" && (text[k + 1] === "(" || text[k + 1] === "{")) {
      k = text[k + 1] === "(" ? matchParen(text, k + 2, depth + 1) : matchBrace(text, k + 2, depth + 1, inDouble);
      if (k === -1) return -1;
    } else if (c === "{") open++;
    else if (c === "}" && --open === 0) return k;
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
function readDollar(text: string, i: number, inDouble: boolean): { seg: ParamSegment | SubstSegment; next: number } | null {
  const c = text[i + 1];
  if (c === "{") {
    const end = matchBrace(text, i + 2, 0, inDouble);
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

/** `$'…'` ouvert à l'indice `i` : texte décodé (séquences ANSI-C), jamais développé. */
function readAnsi(text: string, i: number): { text: string; next: number } {
  let k = i + 2;
  while (k < text.length && text[k] !== "'") k += text[k] === "\\" ? 2 : 1;
  if (k >= text.length) throw new LexError(eof("'"));
  return { text: decodeEscapes(text.slice(i + 2, k), "ansi").text, next: k + 1 };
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
      const d = readDollar(text, k, true);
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
  const progress = { tokens: [] as Token[], at: 0 };
  try {
    return { ok: true, tokens: tokenize(text, progress) };
  } catch (e) {
    if (!(e instanceof LexError)) throw e;
    let line = 1;
    for (let k = 0; k < progress.at; k++) if (text.charCodeAt(k) === 10) line++;
    return { ok: false, error: e.message, tokens: progress.tokens, line };
  }
}

/** `progress` : jetons déjà lus et début du mot (ou du caractère) en cours, pour situer une erreur. */
function tokenize(text: string, progress: { tokens: Token[]; at: number }): Token[] {
  const tokens = progress.tokens;
  let segments: WordSegment[] = [];
  let lit = "";
  let start = -1;
  // Numéro de ligne d'une position (positions demandées dans l'ordre croissant : une seule passe).
  let lineNo = 1;
  let scanned = 0;
  const lineAt = (pos: number) => {
    for (; scanned < pos; scanned++) if (text.charCodeAt(scanned) === 10) lineNo++;
    return lineNo;
  };

  const pushLit = () => {
    if (lit !== "") segments.push({ kind: "literal", text: lit });
    lit = "";
  };
  const begin = (i: number) => {
    if (start === -1) start = i;
  };
  const flush = (end: number) => {
    pushLit();
    if (start !== -1) tokens.push({ kind: "word", word: { raw: text.slice(start, end), segments }, line: lineAt(start) });
    segments = [];
    start = -1;
  };
  const op = (o: Operator, at: number) => tokens.push({ kind: "op", op: o, line: lineAt(at) });

  let i = 0;
  while (i < text.length) {
    progress.at = start !== -1 ? start : i;
    const c = text[i];
    const n = text[i + 1];
    if (c === " " || c === "\t") {
      flush(i);
      i++;
    } else if (c === "\n") {
      flush(i);
      op("\n", i);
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
    } else if (c === "$" && n === "'") {
      begin(i);
      pushLit();
      const a = readAnsi(text, i);
      segments.push({ kind: "single", text: a.text });
      i = a.next;
    } else if (c === "$" && n === '"') {
      // $"…" : traduction selon la langue, sans effet avec LANG=C.UTF-8.
      begin(i);
      pushLit();
      const d = readDouble(text, i + 1);
      segments.push({ kind: "double", parts: d.parts });
      i = d.next;
    } else if (c === "$") {
      begin(i);
      const d = readDollar(text, i, false);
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
      tokens.push({ kind: "redir", op: o, fd, line: lineAt(i) });
      i += o.length;
    } else if (c === "&") {
      flush(i);
      if (n === "&") {
        op("&&", i);
        i += 2;
      } else if (n === ">") {
        const append = text[i + 2] === ">";
        tokens.push({ kind: "redir", op: append ? "&>>" : "&>", fd: null, line: lineAt(i) });
        i += append ? 3 : 2;
      } else {
        op("&", i);
        i++;
      }
    } else if (c === "|") {
      flush(i);
      const o = n === "|" ? "||" : n === "&" ? "|&" : "|";
      op(o, i);
      i += o.length;
    } else if (c === ";") {
      flush(i);
      const o = n === ";" ? ";;" : ";";
      op(o, i);
      i += o.length;
    } else if (c === "(" || c === ")") {
      flush(i);
      op(c, i);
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

/**
 * Lit tout `text` comme un seul mot (espaces et opérateurs compris) : le mot d'un `${X:-mot}` ou d'un
 * `$((…))`. Avec `inDouble`, comme entre guillemets doubles : seuls `$`, `` ` `` et `\\` sont spéciaux
 * (les `"` intérieurs sont retirés).
 */
export function lexWord(text: string, inDouble: boolean): { ok: true; segments: WordSegment[] } | { ok: false; error: string } {
  try {
    return { ok: true, segments: inDouble ? doubleBody(text) : wordBody(text) };
  } catch (e) {
    if (e instanceof LexError) return { ok: false, error: e.message };
    throw e;
  }
}

function doubleBody(text: string): WordSegment[] {
  const parts: DoubleQuotedPart[] = [];
  let lit = "";
  const flush = () => {
    if (lit !== "") parts.push({ kind: "literal", text: lit });
    lit = "";
  };
  for (let k = 0; k < text.length; ) {
    const c = text[k];
    if (c === "\\" && k + 1 < text.length && DQ_ESCAPABLE.has(text[k + 1])) {
      lit += text[k + 1];
      k += 2;
    } else if (c === '"') {
      k++;
    } else if (c === "$" && readDollar(text, k, true)) {
      const d = readDollar(text, k, true)!;
      flush();
      parts.push(d.seg);
      k = d.next;
    } else if (c === "`") {
      const b = readBacktick(text, k);
      flush();
      parts.push(b.seg);
      k = b.next;
    } else {
      lit += c;
      k++;
    }
  }
  flush();
  return [{ kind: "double", parts }];
}

function wordBody(text: string): WordSegment[] {
  const segments: WordSegment[] = [];
  let lit = "";
  const flush = () => {
    if (lit !== "") segments.push({ kind: "literal", text: lit });
    lit = "";
  };
  for (let k = 0; k < text.length; ) {
    const c = text[k];
    const n = text[k + 1];
    if (c === "\\") {
      flush();
      segments.push({ kind: "escaped", text: n ?? "\\" });
      k += n === undefined ? 1 : 2;
    } else if (c === "'") {
      const end = text.indexOf("'", k + 1);
      if (end === -1) throw new LexError(eof("'"));
      flush();
      segments.push({ kind: "single", text: text.slice(k + 1, end) });
      k = end + 1;
    } else if (c === '"') {
      flush();
      const d = readDouble(text, k);
      segments.push({ kind: "double", parts: d.parts });
      k = d.next;
    } else if (c === "$" && n === "'") {
      flush();
      const a = readAnsi(text, k);
      segments.push({ kind: "single", text: a.text });
      k = a.next;
    } else if (c === "$" && readDollar(text, k, false)) {
      const d = readDollar(text, k, false)!;
      flush();
      segments.push(d.seg);
      k = d.next;
    } else if (c === "`") {
      flush();
      const b = readBacktick(text, k);
      segments.push(b.seg);
      k = b.next;
    } else {
      lit += c;
      k++;
    }
  }
  flush();
  return segments;
}
