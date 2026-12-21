import type { Cred } from "../world/perm";
import type { Vfs } from "../world/vfs";
import { ArithError, ArithLimit, evaluate } from "./arith";
import { isName, type ParamSegment, type SubstSegment, type Word, type WordSegment } from "./ast";
import { ReplayBudgetError } from "./budget";
import { compilePattern, globPaths, matchAt, PatternBudgetExceeded, type PatChar, type PatternSteps } from "./glob";
import { lex, lexWord } from "./lexer";
import {
  LimitExceeded,
  limitMessage,
  MAX_BRACE_DEPTH,
  MAX_BRACE_GROUPS,
  MAX_BRACE_ITEMS,
  MAX_EXPANDED_CHARS,
  MAX_GLOB_MATCHES,
  MAX_HISTORY_LINE,
  MAX_PATTERN_STEPS,
  MAX_PATTERN_VALUE,
  MAX_WORDS_PER_COMMAND,
} from "./limits";

/**
 * Développement des mots d'une commande, dans l'ordre de bash : accolades, tilde, paramètres, substitutions
 * de commande et arithmétique, découpage en mots (hors guillemets), motifs de chemins, suppression des
 * guillemets. Aussi : le développement de l'historique (`!!`, `!n`) d'une ligne tapée.
 */

/**
 * Développement impossible (`${X:?}`, substitution incorrecte, erreur arithmétique, borne) : comme dans
 * bash interactif, le reste de la ligne n'est pas exécuté ; `message` va sur la sortie d'erreur.
 */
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
  /** Identité du shell : les motifs ne voient que les dossiers qu'elle peut lire (absente : root). */
  cred?: Cred;
  /** Exécute `$(…)` : sa sortie (fins de ligne retirées) ; ses erreurs vont directement au terminal. */
  substitute(source: string): string;
  /** Caractères déjà produits pour la commande (`MAX_EXPANDED_CHARS`) ; partagé par tous ses mots. */
  budget?: { used: number };
  /** Rejeu serveur : vrai quand le budget de temps est dépassé. */
  shouldStop?: () => boolean;
  /** Pas de travail faits depuis le début de la commande (contrôle du budget tous les 64 pas). */
  ticks?: number;
  /** Travail arithmétique de toute la ligne (`MAX_ARITH_LINE_WORK`). */
  arithWork?: { used: number };
  /** Étapes de comparaison des motifs quelconques de `${X#…}` pour toute la ligne (`MAX_PATTERN_STEPS`). */
  patternSteps?: PatternSteps;
  /** `$$` : numéro du processus du shell (absent : non simulé). */
  shellPid?: number;
}

const unsupported = (what: string) => new ExpansionError(`bash: (CyberLab) ${what}`);
/** Au-delà de PATH_MAX (Linux), aucun chemin ne peut correspondre : le motif reste tel quel. */
const PATH_MAX = 4096;

/** Un pas de travail (mot d'accolades, champ, position essayée, dossier parcouru) : budget contrôlé tous les 64 pas. */
function tick(ctx: ExpandContext): void {
  ctx.ticks = (ctx.ticks ?? 0) + 1;
  if (ctx.ticks % 64 === 0 && ctx.shouldStop?.()) throw new ReplayBudgetError();
}

/** Compte `n` caractères produits pour la commande ; au-delà de la borne, la ligne s'arrête. */
function charge(ctx: ExpandContext, n: number): void {
  const budget = (ctx.budget ??= { used: 0 });
  budget.used += n;
  if (budget.used > MAX_EXPANDED_CHARS) {
    throw new LimitExceeded(limitMessage("nombre de caractères produits par le développement d'une commande", MAX_EXPANDED_CHARS));
  }
}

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

const braceLimit = () => new LimitExceeded(limitMessage("nombre de mots produits par les accolades", MAX_BRACE_ITEMS));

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

/** Développement des accolades d'un mot : chaque résultat, de gauche à droite (le mot seul s'il n'en a pas). */
function braceWords(pieces: Piece[], ctx: ExpandContext): Piece[][] {
  if (!pieces.some((p) => p.t === "lit" && p.text.includes("{"))) return [pieces];
  return braces(toItems(pieces), ctx).map(fromItems);
}

/**
 * Premier groupe d'accolades à développer de `items` (`{a,b}` ou suite `{1..3}`), trouvé en une passe :
 * position, `}` fermante et mots possibles ; `null` s'il n'y en a pas. Une `{` jamais fermée ne compte pas.
 * L'imbrication réelle des groupes appariés est bornée (`MAX_BRACE_DEPTH`).
 */
function firstGroup(items: Item[]): { at: number; close: number; alts: Item[][] } | null {
  const open: { at: number; commas: number[] }[] = [];
  const groups = new Map<number, { close: number; commas: number[] }>();
  /** `{` englobante de chaque `{` (fermée ou non), pour mesurer l'imbrication des groupes à virgules. */
  const parent = new Map<number, number>();
  items.forEach((it, j) => {
    if (isCh(it, "{")) {
      if (open.length > 0) parent.set(j, open[open.length - 1].at);
      open.push({ at: j, commas: [] });
    } else if (isCh(it, ",") && open.length > 0) open[open.length - 1].commas.push(j);
    else if (isCh(it, "}") && open.length > 0) {
      const g = open.pop()!;
      groups.set(g.at, { close: j, commas: g.commas });
    }
  });
  // Imbrication réelle : groupes à virgules les uns dans les autres (positions croissantes : l'englobant
  // est mesuré avant).
  const depth = new Map<number, number>();
  for (let j = 0; j < items.length; j++) {
    if (!isCh(items[j], "{")) continue;
    const up = parent.get(j);
    const d = (up === undefined ? 0 : (depth.get(up) ?? 0)) + ((groups.get(j)?.commas.length ?? 0) > 0 ? 1 : 0);
    if (d > MAX_BRACE_DEPTH) throw new LimitExceeded(limitMessage("niveau d'imbrication des accolades", MAX_BRACE_DEPTH));
    depth.set(j, d);
  }
  for (let i = 0; i < items.length; i++) {
    const g = groups.get(i);
    if (!g) continue;
    let alts: Item[][] | null;
    if (g.commas.length > 0) {
      alts = [];
      let from = i + 1;
      for (const c of [...g.commas, g.close]) {
        alts.push(items.slice(from, c));
        from = c + 1;
      }
    } else {
      alts = sequence(items.slice(i + 1, g.close))?.map((s) => [...s].map((ch) => ({ ch }))) ?? null;
    }
    if (alts === null) continue;
    if (alts.length > MAX_BRACE_ITEMS) throw braceLimit();
    return { at: i, close: g.close, alts };
  }
  return null;
}

/**
 * Développement des accolades (`a{b,c}d`, `{1..3}`) : chaque résultat, de gauche à droite, sans
 * récursion (Ruling P7-R23) : une pile de groupes en cours, chacun produisant ses mots un par un. Groupes
 * en cours sur un même chemin (côte à côte ou imbriqués) : `MAX_BRACE_GROUPS` ; chaque mot parcouru est
 * compté dans le budget de développement de la commande.
 */
function braces(items: Item[], ctx: ExpandContext): Item[][] {
  type Frame = { prefix: Item[]; alts: Item[][]; suffix: Item[]; next: number };
  const out: Item[][] = [];
  const frames: Frame[] = [];
  let cur: Item[] | null = items;
  for (;;) {
    if (cur === null) {
      const top = frames[frames.length - 1];
      if (!top) return out;
      if (top.next >= top.alts.length) {
        frames.pop();
        continue;
      }
      cur = [...top.prefix, ...top.alts[top.next++], ...top.suffix];
    }
    charge(ctx, cur.length);
    tick(ctx);
    const g = firstGroup(cur);
    if (g === null) {
      out.push(cur);
      if (out.length > MAX_BRACE_ITEMS) throw braceLimit();
    } else {
      if (frames.length >= MAX_BRACE_GROUPS) throw new LimitExceeded(limitMessage("nombre de groupes d'accolades d'un mot", MAX_BRACE_GROUPS));
      frames.push({ prefix: cur.slice(0, g.at), alts: g.alts, suffix: cur.slice(g.close + 1), next: 0 });
    }
    cur = null;
  }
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

/** Morceau d'un champ : texte d'un seul tenant, protégé (`q`) ou non (soumis aux motifs). */
type Run = { text: string; q: boolean };
type Field = { runs: Run[]; quoted: boolean };

const fieldText = (f: Field) => f.runs.map((r) => r.text).join("");
const fieldLength = (f: Field) => f.runs.reduce((n, r) => n + r.text.length, 0);
const fieldHasGlob = (f: Field) => f.runs.some((r) => !r.q && /[*?[]/.test(r.text));
const fieldPattern = (f: Field): PatChar[] => f.runs.flatMap((r) => [...r.text].map((c) => ({ c, q: r.q })));
const wordsLimit = () => new LimitExceeded(limitMessage("nombre de mots d'une commande", MAX_WORDS_PER_COMMAND));

/**
 * Forme simple d'un motif, décidée sur ses morceaux (sans un objet par caractère) et traitée en temps
 * linéaire : texte sans joker (`lit`), `*texte` (`star-lit`), `texte*` (`lit-star`) ; sinon `null`.
 */
function simplePattern(runs: Run[]): { kind: "lit" | "star-lit" | "lit-star"; text: string } | null {
  const jokers: { c: string; at: number }[] = [];
  let offset = 0;
  for (const r of runs) {
    if (!r.q) for (const m of r.text.matchAll(/[*?[]/g)) if (jokers.push({ c: m[0], at: offset + m.index! }) > 1) return null;
    offset += r.text.length;
  }
  const text = runs.map((r) => r.text).join("");
  if (jokers.length === 0) return { kind: "lit", text };
  const [j] = jokers;
  if (j.c !== "*") return null;
  if (j.at === 0) return { kind: "star-lit", text: text.slice(1) };
  if (j.at === text.length - 1) return { kind: "lit-star", text: text.slice(0, -1) };
  return null;
}

class Fields {
  readonly out: Field[] = [];
  private cur: Field = { runs: [], quoted: false };
  private pendingBreak = false;

  constructor(
    /** Séparateurs (`IFS`) ; `null` : pas de découpage (affectation, motif). */
    private readonly ifs: string | null,
    private readonly ctx: ExpandContext,
  ) {}

  private settle(): void {
    if (this.pendingBreak) this.finish(false);
    this.pendingBreak = false;
  }

  private finish(force: boolean): void {
    if (force || this.cur.runs.length > 0 || this.cur.quoted) {
      // Arrêt au plus tôt : un découpage de 1 Mio en mots d'un caractère ne doit pas tout allouer.
      if (this.out.push(this.cur) > MAX_WORDS_PER_COMMAND) throw wordsLimit();
    }
    this.cur = { runs: [], quoted: false };
  }

  private push(text: string, q: boolean): void {
    if (text === "") return;
    charge(this.ctx, text.length);
    const last = this.cur.runs[this.cur.runs.length - 1];
    if (last?.q === q) last.text += text;
    else this.cur.runs.push({ text, q });
  }

  /** Texte tapé (`q` : protégé). */
  text(text: string, q: boolean): void {
    this.settle();
    this.push(text, q);
    if (q) this.cur.quoted = true;
  }

  /** Résultat d'un développement hors guillemets : découpé selon `IFS`, soumis aux motifs. */
  split(value: string): void {
    const ifs = this.ifs;
    if (ifs === null || ifs === "") {
      this.settle();
      this.push(value, false);
      return;
    }
    for (let i = 0; i < value.length; ) {
      const c = value[i];
      if (!ifs.includes(c)) {
        let j = i + 1;
        while (j < value.length && !ifs.includes(value[j])) j++;
        this.settle();
        this.push(value.slice(i, j), false);
        i = j;
      } else {
        if (c === " " || c === "\t" || c === "\n") {
          if (this.cur.runs.length > 0 || this.cur.quoted) this.pendingBreak = true;
        } else {
          this.pendingBreak = false;
          this.finish(true);
        }
        i++;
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
    } else if (this.cur.runs.length > 0 || this.cur.quoted) {
      this.pendingBreak = true;
    }
  }

  end(): Field[] {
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
  if (name === "$") {
    if (ctx.shellPid !== undefined) return String(ctx.shellPid);
    throw unsupported("le numéro de processus du shell « $$ » n'est pas simulé");
  }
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
        if (!isName(name)) throw new ExpansionError(`bash: $${name}: cannot assign in this way`);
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
    const runs = expandToPattern(word, this.ctx);
    const simple = simplePattern(runs);
    if (simple) return stripSimple(v, op, simple.kind, simple.text);
    // Motif quelconque : chaque position est essayée ; valeur et motif bornés avant de construire quoi
    // que ce soit, puis étapes de comparaison comptées pour toute la commande.
    const tooLong = () => new LimitExceeded(limitMessage("nombre de caractères d'une valeur filtrée par ${…#…} ou ${…%…}", MAX_PATTERN_VALUE));
    // Un caractère compte au plus deux unités UTF-16 : rejet avant de découper la valeur.
    if (v.length > 2 * MAX_PATTERN_VALUE || runs.reduce((n, r) => n + r.text.length, 0) > 2 * MAX_PATTERN_VALUE) throw tooLong();
    const chars = [...v];
    const pattern = runs.flatMap((r) => [...r.text].map((c) => ({ c, q: r.q })));
    if (chars.length > MAX_PATTERN_VALUE || pattern.length > MAX_PATTERN_VALUE) throw tooLong();
    const compiled = compilePattern(pattern);
    const steps = (this.ctx.patternSteps ??= { left: MAX_PATTERN_STEPS });
    const n = chars.length;
    const cut = (i: number, j: number) => chars.slice(i, j).join("");
    const positions = (shortestFirst: boolean, fromStart: boolean) => {
      const asc = [...Array(n + 1).keys()];
      return shortestFirst === fromStart ? asc : asc.reverse();
    };
    try {
      if (op === "#" || op === "##") {
        for (const i of positions(op === "#", true)) {
          tick(this.ctx);
          if (matchAt(compiled, chars, 0, i, steps)) return cut(i, n);
        }
      } else {
        for (const i of positions(op === "%", false)) {
          tick(this.ctx);
          if (matchAt(compiled, chars, i, n, steps)) return cut(0, i);
        }
      }
    } catch (e) {
      if (e instanceof PatternBudgetExceeded) {
        throw new LimitExceeded(limitMessage("nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne", MAX_PATTERN_STEPS));
      }
      throw e;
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

/**
 * `${X#…}` et compagnie pour les motifs simples, en temps linéaire : `texte`, `*texte`, `texte*`
 * (`#` : plus court préfixe, `##` : plus long, `%` : plus court suffixe, `%%` : plus long).
 */
function stripSimple(v: string, op: string, kind: "lit" | "star-lit" | "lit-star", t: string): string {
  const prefix = op.startsWith("#");
  const longest = op.length === 2;
  if (kind === "lit") {
    if (t === "") return v;
    if (prefix) return v.startsWith(t) ? v.slice(t.length) : v;
    return v.endsWith(t) ? v.slice(0, v.length - t.length) : v;
  }
  // Le `*` seul (texte vide) : le plus court est vide, le plus long est toute la valeur.
  if (t === "") return longest ? "" : v;
  if (kind === "star-lit") {
    if (prefix) {
      const at = longest ? v.lastIndexOf(t) : v.indexOf(t);
      return at === -1 ? v : v.slice(at + t.length);
    }
    if (!v.endsWith(t)) return v;
    return longest ? "" : v.slice(0, v.length - t.length);
  }
  if (prefix) {
    if (!v.startsWith(t)) return v;
    return longest ? "" : v.slice(t.length);
  }
  const at = longest ? v.indexOf(t) : v.lastIndexOf(t);
  return at === -1 ? v : v.slice(0, at);
}

function arithmetic(text: string, ctx: ExpandContext): string {
  const expr = expandToString(text, ctx, true);
  try {
    return String(evaluate(expr, (name) => lookup(name, ctx), { line: ctx.arithWork, shouldStop: ctx.shouldStop }));
  } catch (e) {
    if (e instanceof ArithLimit) throw new LimitExceeded(`bash: ${e.message}`);
    if (e instanceof ArithError) throw new ExpansionError(`bash: ${e.message}`);
    throw e;
  }
}

/** Texte d'un mot développé sans découpage ni motifs (`mot` d'un `${X:=mot}`, expression arithmétique). */
function expandToString(word: string, ctx: ExpandContext, inDouble: boolean): string {
  const lexed = lexWord(word, inDouble);
  if (!lexed.ok) throw new ExpansionError(lexed.error, 2);
  const f = new Fields(null, ctx);
  new Expander(ctx, f).pieces(tilde(piecesOf(lexed.segments), ctx));
  return f.end().map(fieldText).join("");
}

/** Motif d'un `${X%motif}`, en morceaux : ce qui est entre guillemets y est littéral. */
function expandToPattern(word: string, ctx: ExpandContext): Run[] {
  const lexed = lexWord(word, false);
  if (!lexed.ok) throw new ExpansionError(lexed.error, 2);
  const f = new Fields(null, ctx);
  new Expander(ctx, f).pieces(piecesOf(lexed.segments));
  return f.end().flatMap((x) => x.runs);
}

// ———————————————————————————————————————— points d'entrée

function ifsOf(ctx: ExpandContext): string {
  return ctx.vars.get("IFS") ?? " \t\n";
}

/** Mots d'une commande (ou d'une liste de `for`) après tous les développements. */
export function expandWords(words: Word[], ctx: ExpandContext): string[] {
  const out: string[] = [];
  for (const w of words) {
    for (const pieces of braceWords(piecesOf(w.segments), ctx)) {
      const f = new Fields(ifsOf(ctx), ctx);
      new Expander(ctx, f).pieces(tilde(pieces, ctx));
      for (const field of f.end()) {
        tick(ctx);
        const text = fieldText(field);
        if (fieldHasGlob(field) && fieldLength(field) <= PATH_MAX) {
          const matches = globPaths(fieldPattern(field), { vfs: ctx.vfs, cwd: ctx.cwd, cred: ctx.cred }, MAX_GLOB_MATCHES, () => tick(ctx));
          if (matches === null) throw new LimitExceeded(limitMessage("nombre de chemins trouvés par un motif", MAX_GLOB_MATCHES));
          out.push(...(matches.length > 0 ? matches : [text]));
        } else out.push(text);
        if (out.length > MAX_WORDS_PER_COMMAND) throw wordsLimit();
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
  const f = new Fields(null, ctx);
  new Expander(ctx, f).pieces(assignmentTilde(pieces, ctx));
  const value = f.end().map(fieldText).join("");
  return { name: m[1], value, append: m[2] === "+" };
}

// ———————————————————————————————————————— historique

export type HistoryExpansion = { ok: true; line: string; changed: boolean } | { ok: false; error: string };

/** Conseil ajouté au refus de bash quand le « ! » faisait sans doute partie du texte (mot de passe…). */
export const HISTORY_HINT =
  "(CyberLab) hors apostrophes, « ! » rappelle une commande de l'historique : écris ce texte entre apostrophes ('…').";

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
    // Comme bash : pas devant une espace, `=`, `(` ou la fin ; ni dans `$!`, `[!…]` (motif) ou `${!…}`.
    const literal =
      c !== "!" ||
      single ||
      n === undefined ||
      /[\s=(]/.test(n) ||
      (double && n === '"') ||
      line[i - 1] === "$" ||
      (line[i - 1] === "[" && line.includes("]", i + 1)) ||
      (line[i - 1] === "{" && line[i - 2] === "$" && line.includes("}", i + 1));
    if (literal) {
      out += c;
      continue;
    }
    let event: string | undefined;
    let spec: string;
    let j = i + 1;
    // Entre guillemets doubles, ou devant `&`, `;`… : le « ! » était sans doute du texte.
    let hint = double ? `\n${HISTORY_HINT}` : "";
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
      return { ok: false, error: `bash: (CyberLab) la forme « !${n} » de l'historique n'est pas simulée : seuls !!, !n, !-n, !texte et !$ le sont${hint}` };
    } else {
      // Texte cherché : il s'arrête avant un guillemet, sauf s'il commence par lui (`!'b'`) ; vide devant `&`, `;`…
      const rest = line.slice(i + 1);
      const text = (/^[^\s;&|()<>"'`:]+/.exec(rest) ?? /^[^\s;&|()<>:]+/.exec(rest))?.[0] ?? "";
      if (text === "") hint = `\n${HISTORY_HINT}`;
      spec = `!${text}`;
      j = i + 1 + text.length;
      for (let k = history.length - 1; text !== "" && k >= 0 && event === undefined; k--) if (history[k].startsWith(text)) event = history[k];
    }
    if (line[j] === ":" && line[j + 1] !== undefined && !/\s/.test(line[j + 1])) {
      return { ok: false, error: `bash: (CyberLab) les désignateurs « ${spec}:… » de l'historique ne sont pas simulés${hint}` };
    }
    if (event === undefined) return { ok: false, error: `bash: ${spec}: event not found${hint}` };
    out += event;
    changed = true;
    i = j - 1;
  }
  if (changed && out.length > MAX_HISTORY_LINE) {
    return { ok: false, error: limitMessage("nombre de caractères d'une ligne développée par l'historique", MAX_HISTORY_LINE) };
  }
  return { ok: true, line: out, changed };
}
