import type { Vfs } from "../world/vfs";
import { ArithError, evaluate } from "./arith";
import type { ParamSegment, SubstSegment, Word, WordSegment } from "./ast";
import { globPaths, hasGlob, matchPattern, type PatChar } from "./glob";
import { lex, lexWord } from "./lexer";
import {
  limitMessage,
  MAX_BRACE_ITEMS,
  MAX_GLOB_MATCHES,
  MAX_HISTORY_LINE,
  MAX_PATTERN_VALUE,
  MAX_WORDS_PER_COMMAND,
} from "./limits";

/**
 * Développement des mots d'une commande, dans l'ordre de bash : accolades, tilde, paramètres, substitutions
 * de commande et arithmétique, découpage en mots (hors guillemets), motifs de chemins, suppression des
 * guillemets. Aussi : le développement de l'historique (`!!`, `!n`) d'une ligne tapée.
 */

/** Développement impossible : la commande n'est pas exécutée, `message` va sur la sortie d'erreur. */
export class ExpansionError extends Error {
  constructor(
    message: string,
    readonly status = 1,
  ) {
    super(message);
  }
}

export interface ExpandContext {
  /** Variables du shell (modifiées par `${X:=…}`). */
  vars: Map<string, string>;
  /** `$?`. */
  lastStatus: number;
  /** `$0` et paramètres positionnels (`$1`, `$#`, `$@`). */
  args: { zero: string; params: readonly string[] };
  user: string;
  /** Dossier personnel de l'utilisateur (`~` quand `HOME` n'est pas défini). */
  home: string;
  cwd: string;
  vfs: Vfs;
  /** Exécute `$(…)` : sa sortie (fins de ligne retirées) ; ses erreurs vont directement au terminal. */
  substitute(source: string): string;
}

const unsupported = (what: string) => new ExpansionError(`bash: (CyberLab) ${what}`);
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ———————————————————————————————————————— morceaux d'un mot

type Piece =
  /** Texte tapé hors guillemets (accolades, tilde, motifs ; jamais découpé). */
  | { t: "lit"; text: string }
  /** Texte protégé (guillemets, `\`). */
  | { t: "q"; text: string }
  | { t: "param"; seg: ParamSegment; q: boolean }
  | { t: "subst"; seg: SubstSegment; q: boolean };

function piecesOf(segments: WordSegment[]): Piece[] {
  const out: Piece[] = [];
  for (const s of segments) {
    if (s.kind === "literal") out.push({ t: "lit", text: s.text });
    else if (s.kind === "escaped" || s.kind === "single") out.push({ t: "q", text: s.text });
    else if (s.kind === "double") {
      if (s.parts.length === 0) out.push({ t: "q", text: "" });
      for (const p of s.parts) {
        if (p.kind === "literal") out.push({ t: "q", text: p.text });
        else if (p.kind === "param") out.push({ t: "param", seg: p, q: true });
        else out.push({ t: "subst", seg: p, q: true });
      }
    } else if (s.kind === "param") out.push({ t: "param", seg: s, q: false });
    else out.push({ t: "subst", seg: s, q: false });
  }
  return out;
}

// ———————————————————————————————————————— accolades

type Item = { ch: string } | { piece: Piece };

const isCh = (it: Item | undefined, c: string) => it !== undefined && "ch" in it && it.ch === c;

function toItems(pieces: Piece[]): Item[] {
  return pieces.flatMap((p): Item[] => (p.t === "lit" ? [...p.text].map((ch) => ({ ch })) : [{ piece: p }]));
}

function fromItems(items: Item[]): Piece[] {
  const out: Piece[] = [];
  for (const it of items) {
    if ("ch" in it) {
      const last = out[out.length - 1];
      if (last?.t === "lit") last.text += it.ch;
      else out.push({ t: "lit", text: it.ch });
    } else out.push(it.piece);
  }
  return out;
}

const braceLimit = () => new ExpansionError(limitMessage("nombre de mots produits par les accolades", MAX_BRACE_ITEMS));

/** `{1..5}`, `{a..e}`, `{01..10..2}` : les mots de la suite, ou `null` si le texte n'en est pas une. */
function sequence(items: Item[]): string[] | null {
  if (!items.every((it) => "ch" in it)) return null;
  const text = items.map((it) => (it as { ch: string }).ch).join("");
  const num = /^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/.exec(text);
  const chr = /^([A-Za-z])\.\.([A-Za-z])(?:\.\.(-?\d+))?$/.exec(text);
  const m = num ?? chr;
  if (!m) return null;
  const step = Math.abs(Number(m[3] ?? "1")) || 1;
  const a = num ? Number(m[1]) : m[1].charCodeAt(0);
  const b = num ? Number(m[2]) : m[2].charCodeAt(0);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
  if (Math.floor(Math.abs(b - a) / step) + 1 > MAX_BRACE_ITEMS) throw braceLimit();
  const padded = num && [m[1], m[2]].some((s) => /^-?0\d/.test(s));
  const width = padded ? Math.max(m[1].length, m[2].length) : 0;
  const out: string[] = [];
  for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? step : -step) {
    if (!num) out.push(String.fromCharCode(v));
    else if (width > 0) out.push((v < 0 ? "-" : "") + String(Math.abs(v)).padStart(width - (v < 0 ? 1 : 0), "0"));
    else out.push(String(v));
  }
  return out;
}

/** Développement des accolades (`a{b,c}d`, `{1..3}`) : chaque résultat, de gauche à droite. */
function braces(items: Item[]): Item[][] {
  for (let i = 0; i < items.length; i++) {
    if (!isCh(items[i], "{")) continue;
    let depth = 0;
    let close = -1;
    const commas: number[] = [];
    for (let j = i; j < items.length; j++) {
      if (isCh(items[j], "{")) depth++;
      else if (isCh(items[j], "}") && --depth === 0) {
        close = j;
        break;
      } else if (isCh(items[j], ",") && depth === 1) commas.push(j);
    }
    if (close === -1) continue;
    let alts: Item[][] | null = null;
    if (commas.length > 0) {
      alts = [];
      let from = i + 1;
      for (const c of [...commas, close]) {
        alts.push(items.slice(from, c));
        from = c + 1;
      }
    } else {
      alts = sequence(items.slice(i + 1, close))?.map((s) => [...s].map((ch) => ({ ch }))) ?? null;
    }
    if (alts === null) continue;
    if (alts.length > MAX_BRACE_ITEMS) throw braceLimit();
    const prefix = items.slice(0, i);
    const suffix = items.slice(close + 1);
    const out: Item[][] = [];
    for (const alt of alts) {
      for (const r of braces([...prefix, ...alt, ...suffix])) {
        out.push(r);
        if (out.length > MAX_BRACE_ITEMS) throw braceLimit();
      }
    }
    return out;
  }
  return [items];
}

// ———————————————————————————————————————— tilde

function tildeValue(prefix: string, ctx: ExpandContext): string | null {
  if (prefix === "") return ctx.vars.get("HOME") ?? ctx.home;
  if (prefix === ctx.user) return ctx.home;
  if (prefix === "root") return "/root";
  if (prefix === "+") return ctx.vars.get("PWD") ?? ctx.cwd;
  if (prefix === "-") return ctx.vars.get("OLDPWD") ?? null;
  return null;
}

/** `~`, `~/…`, `~utilisateur` en tête du mot (préfixe sans guillemets jusqu'au premier `/`). */
function tilde(pieces: Piece[], ctx: ExpandContext): Piece[] {
  const first = pieces[0];
  if (first?.t !== "lit" || !first.text.startsWith("~")) return pieces;
  const slash = first.text.indexOf("/");
  if (slash === -1 && pieces.length > 1) return pieces;
  const end = slash === -1 ? first.text.length : slash;
  const value = tildeValue(first.text.slice(1, end), ctx);
  if (value === null) return pieces;
  const rest = first.text.slice(end);
  return [{ t: "q", text: value }, ...(rest ? [{ t: "lit", text: rest } as Piece] : []), ...pieces.slice(1)];
}

/** Tilde dans la valeur d'une affectation : en tête et après chaque `:` (`PATH=~/bin:~/x`). */
function assignmentTilde(pieces: Piece[], ctx: ExpandContext): Piece[] {
  const out: Piece[] = [];
  pieces.forEach((p, idx) => {
    if (p.t !== "lit") {
      out.push(p);
      return;
    }
    const last = idx === pieces.length - 1;
    const parts = p.text.split(":");
    parts.forEach((part, k) => {
      if (k > 0) out.push({ t: "lit", text: ":" });
      const atStart = k > 0 || idx === 0;
      const slash = part.indexOf("/");
      const end = slash === -1 ? part.length : slash;
      const endsPiece = k === parts.length - 1 && slash === -1;
      const value = atStart && part.startsWith("~") && !(endsPiece && !last) ? tildeValue(part.slice(1, end), ctx) : null;
      if (value === null) out.push({ t: "lit", text: part });
      else {
        out.push({ t: "q", text: value });
        if (end < part.length) out.push({ t: "lit", text: part.slice(end) });
      }
    });
  });
  return out;
}

// ———————————————————————————————————————— champs (découpage en mots)

class Fields {
  readonly out: { chars: PatChar[]; quoted: boolean }[] = [];
  private cur: { chars: PatChar[]; quoted: boolean } = { chars: [], quoted: false };
  private pendingBreak = false;

  constructor(
    /** Séparateurs (`IFS`) ; `null` : pas de découpage (affectation, motif). */
    private readonly ifs: string | null,
  ) {}

  private settle(): void {
    if (this.pendingBreak) this.finish(false);
    this.pendingBreak = false;
  }

  private finish(force: boolean): void {
    if (force || this.cur.chars.length > 0 || this.cur.quoted) this.out.push(this.cur);
    this.cur = { chars: [], quoted: false };
  }

  /** Texte tapé (`q` : protégé). */
  text(text: string, q: boolean): void {
    this.settle();
    for (const c of text) this.cur.chars.push({ c, q });
    if (q) this.cur.quoted = true;
  }

  /** Résultat d'un développement hors guillemets : découpé selon `IFS`, soumis aux motifs. */
  split(value: string): void {
    if (this.ifs === null) {
      this.settle();
      for (const c of value) this.cur.chars.push({ c, q: false });
      return;
    }
    for (const c of value) {
      if (!this.ifs.includes(c)) {
        this.settle();
        this.cur.chars.push({ c, q: false });
      } else if (c === " " || c === "\t" || c === "\n") {
        if (this.cur.chars.length > 0 || this.cur.quoted) this.pendingBreak = true;
      } else {
        this.pendingBreak = false;
        this.finish(true);
      }
    }
  }

  /** Coupure entre deux paramètres de `$@`. */
  separate(quoted: boolean): void {
    if (quoted && this.ifs !== null) {
      this.pendingBreak = false;
      this.finish(true);
    } else if (this.ifs === null) {
      this.text(" ", quoted);
    } else if (this.cur.chars.length > 0 || this.cur.quoted) {
      this.pendingBreak = true;
    }
  }

  end(): { chars: PatChar[]; quoted: boolean }[] {
    this.finish(false);
    return this.out;
  }
}

// ———————————————————————————————————————— paramètres

function lookup(name: string, ctx: ExpandContext): string | undefined {
  const { params } = ctx.args;
  if (name === "?") return String(ctx.lastStatus);
  if (name === "#") return String(params.length);
  if (name === "0") return ctx.args.zero;
  if (/^\d+$/.test(name)) return params[Number(name) - 1];
  if (name === "@" || name === "*") return params.length > 0 ? params.join(" ") : undefined;
  if (name === "$") throw unsupported("le numéro de processus du shell « $$ » n'est pas simulé");
  if (name === "!") return undefined; // aucune tâche de fond
  if (name === "-") return "himBHs";
  if (name === "RANDOM" || name === "SRANDOM") {
    throw unsupported(`$${name} n'est pas simulé : le simulateur est déterministe (choisis toi-même une valeur)`);
  }
  return ctx.vars.get(name);
}

const PARAM = /^([A-Za-z_][A-Za-z0-9_]*|\d+|[@*?#$!0-9-])([\s\S]*)$/;

class Expander {
  constructor(
    private readonly ctx: ExpandContext,
    private readonly f: Fields,
  ) {}

  /** Développe une suite de morceaux ; `fromWord` : morceaux du mot d'un `${X:-mot}` (texte découpé). */
  pieces(pieces: Piece[], fromWord = false): void {
    for (const p of pieces) {
      if (p.t === "lit") {
        if (fromWord) this.f.split(p.text);
        else this.f.text(p.text, false);
      } else if (p.t === "q") this.f.text(p.text, true);
      else if (p.t === "param") this.param(p.seg, p.q);
      else this.subst(p.seg, p.q);
    }
  }

  private value(v: string, q: boolean): void {
    if (q) this.f.text(v, true);
    else this.f.split(v);
  }

  /** `$@` / `$*` : chaque paramètre positionnel (un mot chacun pour `"$@"`). */
  private all(name: "@" | "*", q: boolean): void {
    const { params } = this.ctx.args;
    if (q && name === "*") {
      const ifs = this.ctx.vars.get("IFS");
      this.f.text(params.join(ifs === undefined ? " " : ifs.slice(0, 1)), true);
      return;
    }
    params.forEach((p, i) => {
      if (i > 0) this.f.separate(q);
      this.value(p, q);
    });
  }

  private param(seg: ParamSegment, q: boolean): void {
    if (!seg.braced) {
      if (seg.name === "@" || seg.name === "*") this.all(seg.name, q);
      else this.value(lookup(seg.name, this.ctx) ?? "", q);
      return;
    }
    const inner = seg.name;
    const raw = `\${${inner}}`;
    if (inner === "#") return this.value(String(this.ctx.args.params.length), q);
    const len = /^#([A-Za-z_][A-Za-z0-9_]*|\d+|[@*?#!0-9-])$/.exec(inner);
    if (len) {
      const n = len[1] === "@" || len[1] === "*" ? this.ctx.args.params.length : [...(lookup(len[1], this.ctx) ?? "")].length;
      return this.value(String(n), q);
    }
    if (inner.startsWith("!") && inner.length > 1) throw unsupported(`la forme « ${raw} » (indirection) n'est pas simulée`);
    const m = PARAM.exec(inner);
    if (!m) throw new ExpansionError(`bash: ${raw}: bad substitution`);
    const [, name, rest] = m;
    const v = lookup(name, this.ctx);
    if (rest === "") {
      if (name === "@" || name === "*") this.all(name, q);
      else this.value(v ?? "", q);
      return;
    }
    const op = /^(:?[-=+?])([\s\S]*)$/.exec(rest);
    if (op) return this.defaults(name, v, op[1], op[2], q);
    const pat = /^(##?|%%?)([\s\S]*)$/.exec(rest);
    if (pat) return this.value(this.strip(v ?? "", pat[1], pat[2]), q);
    if (/^[:/^,@]/.test(rest)) throw unsupported(`la forme « ${raw} » n'est pas simulée`);
    throw new ExpansionError(`bash: ${raw}: bad substitution`);
  }

  /** `${X:-mot}`, `${X:=mot}`, `${X:+mot}`, `${X:?mot}` (sans `:`, seul « non défini » compte). */
  private defaults(name: string, v: string | undefined, op: string, word: string, q: boolean): void {
    const missing = op.startsWith(":") ? v === undefined || v === "" : v === undefined;
    const keepValue = () => {
      if (name === "@" || name === "*") this.all(name, q);
      else this.value(v ?? "", q);
    };
    switch (op.slice(-1)) {
      case "-":
        if (missing) this.word(word, q);
        else keepValue();
        return;
      case "+":
        if (!missing) this.word(word, q);
        return;
      case "=": {
        if (!missing) return keepValue();
        if (!NAME.test(name)) throw new ExpansionError(`bash: $${name}: cannot assign in this way`);
        const value = expandToString(word, this.ctx, q);
        this.ctx.vars.set(name, value);
        this.value(value, q);
        return;
      }
      case "?": {
        if (!missing) return keepValue();
        const text = word === "" ? "parameter null or not set" : expandToString(word, this.ctx, q);
        throw new ExpansionError(`bash: ${name}: ${text}`);
      }
    }
  }

  /** Mot d'un `${X:-mot}` développé à la place du paramètre (découpé s'il est hors guillemets). */
  private word(word: string, q: boolean): void {
    const lexed = lexWord(word, q);
    if (!lexed.ok) throw new ExpansionError(lexed.error, 2);
    this.pieces(tilde(piecesOf(lexed.segments), this.ctx), true);
  }

  /** `${X#motif}`, `${X##motif}`, `${X%motif}`, `${X%%motif}`. */
  private strip(v: string, op: string, word: string): string {
    const pattern = expandToPattern(word, this.ctx);
    const chars = [...v];
    if (chars.length > MAX_PATTERN_VALUE) {
      throw new ExpansionError(limitMessage("nombre de caractères d'une valeur filtrée par ${…#…} ou ${…%…}", MAX_PATTERN_VALUE));
    }
    const n = chars.length;
    const at = (i: number, j: number) => chars.slice(i, j).join("");
    if (op === "#" || op === "##") {
      const order = op === "#" ? [...Array(n + 1).keys()] : [...Array(n + 1).keys()].reverse();
      for (const i of order) if (matchPattern(pattern, at(0, i))) return at(i, n);
    } else {
      const order = op === "%" ? [...Array(n + 1).keys()].reverse() : [...Array(n + 1).keys()];
      for (const i of order) if (matchPattern(pattern, at(i, n))) return at(0, i);
    }
    return v;
  }

  private subst(seg: SubstSegment, q: boolean): void {
    let source = seg.source;
    if (seg.backtick) source = source.replace(q ? /\\([$`\\"])/g : /\\([$`\\])/g, "$1");
    if (!seg.backtick && source.startsWith("(") && source.endsWith(")")) {
      this.value(arithmetic(source.slice(1, -1), this.ctx), q);
      return;
    }
    this.value(this.ctx.substitute(source), q);
  }
}

function arithmetic(text: string, ctx: ExpandContext): string {
  const expr = expandToString(text, ctx, true);
  try {
    return String(evaluate(expr, (name) => lookup(name, ctx)));
  } catch (e) {
    if (e instanceof ArithError) throw new ExpansionError(`bash: ${e.message}`);
    throw e;
  }
}

/** Texte d'un mot développé sans découpage ni motifs (`mot` d'un `${X:=mot}`, expression arithmétique). */
function expandToString(word: string, ctx: ExpandContext, inDouble: boolean): string {
  const lexed = lexWord(word, inDouble);
  if (!lexed.ok) throw new ExpansionError(lexed.error, 2);
  const f = new Fields(null);
  new Expander(ctx, f).pieces(tilde(piecesOf(lexed.segments), ctx));
  return f
    .end()
    .map((x) => x.chars.map((c) => c.c).join(""))
    .join("");
}

/** Motif d'un `${X%motif}` : ce qui est entre guillemets y est littéral. */
function expandToPattern(word: string, ctx: ExpandContext): PatChar[] {
  const lexed = lexWord(word, false);
  if (!lexed.ok) throw new ExpansionError(lexed.error, 2);
  const f = new Fields(null);
  new Expander(ctx, f).pieces(piecesOf(lexed.segments));
  return f.end().flatMap((x) => x.chars);
}

// ———————————————————————————————————————— points d'entrée

function ifsOf(ctx: ExpandContext): string {
  return ctx.vars.get("IFS") ?? " \t\n";
}

/** Mots d'une commande (ou d'une liste de `for`) après tous les développements. */
export function expandWords(words: Word[], ctx: ExpandContext): string[] {
  const out: string[] = [];
  for (const w of words) {
    for (const items of braces(toItems(piecesOf(w.segments)))) {
      const f = new Fields(ifsOf(ctx));
      new Expander(ctx, f).pieces(tilde(fromItems(items), ctx));
      for (const field of f.end()) {
        const text = field.chars.map((c) => c.c).join("");
        if (hasGlob(field.chars)) {
          const matches = globPaths(field.chars, { vfs: ctx.vfs, cwd: ctx.cwd }, MAX_GLOB_MATCHES);
          if (matches === null) throw new ExpansionError(limitMessage("nombre de chemins trouvés par un motif", MAX_GLOB_MATCHES));
          out.push(...(matches.length > 0 ? matches : [text]));
        } else out.push(text);
        if (out.length > MAX_WORDS_PER_COMMAND) {
          throw new ExpansionError(limitMessage("nombre de mots d'une commande", MAX_WORDS_PER_COMMAND));
        }
      }
    }
  }
  return out;
}

/** Affectation `NOM=valeur` / `NOM+=valeur` : valeur développée sans découpage ni motifs. */
export function expandAssignment(word: Word, ctx: ExpandContext): { name: string; value: string; append: boolean } {
  const first = word.segments[0];
  if (first?.kind !== "literal") throw new Error("affectation attendue");
  const m = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=/.exec(first.text);
  if (!m) throw new Error("affectation attendue");
  const rest: WordSegment[] = [{ kind: "literal", text: first.text.slice(m[0].length) }, ...word.segments.slice(1)];
  const pieces = piecesOf(rest).filter((p) => !(p.t === "lit" && p.text === ""));
  const f = new Fields(null);
  new Expander(ctx, f).pieces(assignmentTilde(pieces, ctx));
  const value = f
    .end()
    .map((x) => x.chars.map((c) => c.c).join(""))
    .join("");
  return { name: m[1], value, append: m[2] === "+" };
}

// ———————————————————————————————————————— historique

export type HistoryExpansion = { ok: true; line: string; changed: boolean } | { ok: false; error: string };

/** Dernier mot d'une ligne de l'historique (`!$`), comme le découpage de l'historique de bash. */
function lastWord(line: string): string {
  const lexed = lex(line);
  if (lexed.ok && lexed.tokens.length > 0) {
    const t = lexed.tokens[lexed.tokens.length - 1];
    if (t.kind === "word") return t.word.raw;
    if (t.kind === "op") return t.op === "\n" ? "" : t.op;
    return `${t.fd ?? ""}${t.op}`;
  }
  return line.trim().split(/\s+/).pop() ?? "";
}

/**
 * Développement de l'historique d'une ligne tapée à l'invite, comme bash : `!!` (précédente), `!n`
 * (numéro de `history`), `!-n`, `!texte` (la plus récente qui commence par `texte`), `!$` (dernier mot
 * de la précédente). Pas entre apostrophes, ni après `\`, ni devant une espace, `=`, `(` ou la fin.
 */
export function expandHistory(line: string, history: readonly string[]): HistoryExpansion {
  if (line.startsWith("^")) {
    return { ok: false, error: "bash: (CyberLab) la substitution rapide « ^ancien^nouveau » n'est pas simulée" };
  }
  let out = "";
  let changed = false;
  let single = false;
  let double = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && !single) {
      out += c + (line[i + 1] ?? "");
      i++;
      continue;
    }
    if (c === "'" && !double) single = !single;
    else if (c === '"' && !single) double = !double;
    const n = line[i + 1];
    const literal = c !== "!" || single || n === undefined || /[\s=(]/.test(n) || (double && n === '"') || line[i - 1] === "$";
    if (literal) {
      out += c;
      continue;
    }
    let event: string | undefined;
    let spec: string;
    let j = i + 1;
    if (n === "!" || n === "$") {
      spec = `!${n}`;
      j = i + 2;
      event = history[history.length - 1];
      if (event !== undefined && n === "$") event = lastWord(event);
    } else if (/[0-9]/.test(n) || (n === "-" && /[0-9]/.test(line[i + 2] ?? ""))) {
      const m = /^-?\d+/.exec(line.slice(i + 1))!;
      spec = `!${m[0]}`;
      j = i + 1 + m[0].length;
      const k = Number(m[0]);
      const index = k < 0 ? history.length + k : k - 1;
      event = index >= 0 ? history[index] : undefined;
    } else if (/[#?^*:%{}]/.test(n)) {
      return { ok: false, error: `bash: (CyberLab) la forme « !${n} » de l'historique n'est pas simulée : seuls !!, !n, !-n, !texte et !$ le sont` };
    } else {
      const m = /^[^\s;&|()<>"'`:]+/.exec(line.slice(i + 1))!;
      spec = `!${m[0]}`;
      j = i + 1 + m[0].length;
      for (let k = history.length - 1; k >= 0 && event === undefined; k--) if (history[k].startsWith(m[0])) event = history[k];
    }
    if (line[j] === ":" && line[j + 1] !== undefined && !/\s/.test(line[j + 1])) {
      return { ok: false, error: `bash: (CyberLab) les désignateurs « ${spec}:… » de l'historique ne sont pas simulés` };
    }
    if (event === undefined) return { ok: false, error: `bash: ${spec}: event not found` };
    out += event;
    changed = true;
    i = j - 1;
  }
  if (changed && out.length > MAX_HISTORY_LINE) {
    return { ok: false, error: limitMessage("nombre de caractères d'une ligne développée par l'historique", MAX_HISTORY_LINE) };
  }
  return { ok: true, line: out, changed };
}
