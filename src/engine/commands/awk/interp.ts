import { VfsError, vfsMessage } from "../../world/vfs";
import { formatInteger } from "../builtins";
import { lines } from "../fileutil";
import { unsupportedOption } from "../fs";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, spendWork, tooManyArgs } from "../limits";
import { compileTool, RegexAbort, RegexError, RegexMeter, type GrepRegex } from "../regex";
import { chargeText, readFile, TextOutput, textWorkNotice } from "../textio";
import type { Command, CommandContext, CommandResult } from "../types";
import { AwkSyntaxError, unescapeAwk } from "./lexer";
import { AwkUnsupported, parseProgram, type Expr, type Item, type LValue, type Stmt } from "./parser";

/**
 * Interpréteur d'`awk` (POSIX, messages de GNU awk) : enregistrements (`RS` d'un caractère ou vide),
 * champs (`FS` espace, caractère, vide ou expression régulière), variables, tableaux associatifs,
 * `print`/`printf`, fonctions prédéfinies usuelles. Jamais de commande lancée ni de fichier écrit :
 * `system()`, `getline`, les redirections de `print` et les fonctions définies refusent avec un message.
 *
 * Bornes (en jeu comme au rejeu) : `MAX_AWK_STEPS` instructions par appel (chaque nœud évalué, chaque
 * instruction, et une par `CHARS_PER_STEP` caractères produits ou parcourus : concaténations, `sprintf`,
 * découpage des champs…), chaînes de `MAX_AWK_STRING` caractères, `MAX_AWK_ELEMENTS` éléments de
 * tableaux. Le travail compté dépense celui de la ligne de commande (une unité pour `STEPS_PER_UNIT`) ;
 * les recherches d'expressions régulières sont comptées sur le texte réellement lu (`RegexMeter`).
 */

export const MAX_AWK_STEPS = 1_000_000;
/** Longueur maximale d'une chaîne (comme la sortie maximale d'une commande). */
export const MAX_AWK_STRING = 1024 * 1024;
/** Éléments de tous les tableaux au plus. */
export const MAX_AWK_ELEMENTS = 100_000;
/** Longueur maximale d'un programme. */
export const MAX_AWK_PROGRAM = 65536;
/** Caractères produits ou parcourus pour une instruction. */
const CHARS_PER_STEP = 16;
/** Instructions pour une unité du travail de la ligne. */
const STEPS_PER_UNIT = 64;
/** Expressions dynamiques gardées compilées. */
const REGEX_CACHE = 64;
/** Coût d'une compilation d'expression dynamique (en instructions). */
const COMPILE_STEPS = 256;

const STEPS_MESSAGE = `awk: (CyberLab) arrêt : plus de ${MAX_AWK_STEPS} instructions exécutées (boucle sans fin ?)`;
const STRING_MESSAGE = "awk: (CyberLab) chaîne limitée à 1 Mio";
const ELEMENTS_MESSAGE = `awk: (CyberLab) tableaux limités à ${MAX_AWK_ELEMENTS} éléments`;

/** Valeur lue de l'entrée : texte qui a l'air d'un nombre (comparé comme un nombre). */
class StrNum {
  constructor(
    readonly s: string,
    readonly n: number,
  ) {}
}

/** `undefined` : variable jamais affectée (à la fois "" et 0). */
type V = number | string | StrNum | undefined;
type AwkArray = Map<string, V>;

/** Erreur qui arrête awk : message complet, code. */
class AwkError extends Error {
  constructor(
    message: string,
    readonly code = 2,
  ) {
    super(message);
  }
}

/** Sortie pleine ou travail épuisé : awk s'arrête sans autre message. */
class AwkHalt extends Error {}

/** Suite d'une instruction : normale, `break`, `continue`, `next`, `exit`. */
const Flow = { Normal: 0, Break: 1, Continue: 2, Next: 3, Exit: 4 } as const;
type Flow = (typeof Flow)[keyof typeof Flow];

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;
const isDigit = (c: number) => c >= 48 && c <= 57;

/**
 * Nombre en tête d'un texte (`strtod` : blancs, signe, chiffres, point, exposant), sans expression
 * régulière (temps linéaire même sur 1 Mio) : sa valeur (`null` s'il n'y en a pas) et l'indice atteint
 * (le texte parcouru, compté par l'interpréteur).
 */
function scanNumber(s: string): { n: number | null; end: number } {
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
function scanInput(s: string): { v: V; scanned: number } {
  const m = scanNumber(s);
  if (m.n === null) return { v: s, scanned: m.end };
  let i = m.end;
  while (i < s.length && isSpace(s.charCodeAt(i))) i++;
  return { v: i === s.length ? new StrNum(s, m.n) : s, scanned: i };
}

const isNumeric = (v: V) => typeof v === "number" || v instanceof StrNum || v === undefined;

/** Valeur numérique d'une valeur qui n'est pas un texte (les textes passent par `Interp.num`, compté). */
function toNum(v: number | StrNum | undefined): number {
  if (typeof v === "number") return v;
  if (v === undefined) return 0;
  return v.n;
}

function truthy(v: V): boolean {
  if (typeof v === "number") return v !== 0;
  if (v === undefined) return false;
  if (v instanceof StrNum) return v.n !== 0;
  return v !== "";
}

// ———————————————————————————————————————— mise en forme (printf de C)

/** Chiffres décimaux exacts d'un double au plus (au-delà, son développement décimal ne contient que des zéros). */
const EXACT_DIGITS = 1100;
const big = (n: number) => BigInt(n);

/** `a × 10^k` arrondi au plus proche, à égalité vers le pair (comme printf de C), pour `a` fini et positif. */
function scaledRound(a: number, k: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, a);
  const hi = view.getUint32(0);
  const exp = (hi >>> 20) & 0x7ff;
  let m = (big(hi & 0xfffff) << big(32)) | big(view.getUint32(4));
  let e = -1074;
  if (exp !== 0) {
    m |= big(1) << big(52);
    e = exp - 1075;
  }
  let num = m;
  let den = big(1);
  if (e >= 0) num <<= big(e);
  else den <<= big(-e);
  if (k >= 0) num *= big(10) ** big(k);
  else den *= big(10) ** big(-k);
  const q = num / den;
  const twice = (num % den) * big(2);
  return twice > den || (twice === den && q % big(2) === big(1)) ? q + big(1) : q;
}

/** `%.pf` exact. */
function fixed(a: number, p: number): string {
  const exact = Math.min(p, EXACT_DIGITS);
  let digits = scaledRound(a, exact).toString();
  if (exact === 0) return digits;
  digits = digits.padStart(exact + 1, "0");
  return `${digits.slice(0, -exact)}.${digits.slice(-exact)}${"0".repeat(p - exact)}`;
}

/** `%.pe` exact : mantisse et exposant (au moins deux chiffres). */
function expo(a: number, p: number): { text: string; x: number } {
  const exact = Math.min(p, EXACT_DIGITS);
  let x = a === 0 ? 0 : Number(a.toExponential().split("e")[1]);
  let q = scaledRound(a, exact - x);
  if (a !== 0 && q >= big(10) ** big(exact + 1)) q = scaledRound(a, exact - ++x);
  else if (a !== 0 && q < big(10) ** big(exact)) q = scaledRound(a, exact - --x);
  const digits = q.toString().padStart(exact + 1, "0");
  const mantissa = exact === 0 && p === 0 ? digits : `${digits[0]}.${digits.slice(1)}${"0".repeat(p - exact)}`;
  const ax = Math.abs(x);
  return { text: `${mantissa}e${x < 0 ? "-" : "+"}${ax < 10 ? "0" : ""}${ax}`, x };
}

/** `%e %f %g` (et majuscules) de C. */
function formatFloat(conv: string, n: number, flags: string, width: number, prec: number | undefined): string {
  const lower = conv.toLowerCase();
  let sign = n < 0 || Object.is(n, -0) ? "-" : flags.includes("+") ? "+" : flags.includes(" ") ? " " : "";
  if (!Number.isFinite(n)) {
    if (Number.isNaN(n)) sign = flags.includes("+") ? "+" : sign === "-" ? "-" : "";
    const body = Number.isNaN(n) ? "nan" : "inf";
    return sign + (conv === lower ? body : body.toUpperCase());
  }
  const a = Math.abs(n);
  const p = prec ?? 6;
  let body: string;
  if (lower === "f") body = fixed(a, p);
  else if (lower === "e") body = expo(a, p).text;
  else {
    const P = p === 0 ? 1 : p;
    const e = expo(a, P - 1);
    const x = e.x;
    const alt = flags.includes("#");
    if (x < -4 || x >= P) {
      body = e.text;
      if (!alt) body = body.replace(/\.?0+e/, "e");
    } else {
      body = fixed(a, Math.max(0, P - 1 - x));
      if (!alt && body.includes(".")) body = body.replace(/\.?0+$/, "");
    }
  }
  if (conv !== lower) body = body.toUpperCase();
  if (flags.includes("0") && !flags.includes("-")) body = body.padStart(width - sign.length, "0");
  return sign + body;
}

/** Texte d'un nombre : entier exact s'il est entier, sinon selon `fmt` (`CONVFMT`, `OFMT`). */
function numToStr(n: number, fmt: string, format: (f: string, args: V[]) => string): string {
  if (Number.isInteger(n)) return Math.abs(n) < 1e16 ? String(n) : BigInt(n).toString();
  if (!Number.isFinite(n)) return Number.isNaN(n) ? "-nan" : n > 0 ? "+inf" : "-inf";
  if (fmt === "%.6g") return formatFloat("g", n, "", 0, 6);
  // Un seul format à virgule (`%.2f`…) ; tout autre `CONVFMT`/`OFMT` (`%s`, `%d`, plusieurs %) : le défaut.
  if (!/^[^%]*%[-+ #0]*\d*(\.\d*)?[eEfFgG][^%]*$/.test(fmt)) return formatFloat("g", n, "", 0, 6);
  return format(fmt, [n]);
}

// ———————————————————————————————————————— interpréteur

interface Input {
  name: string;
  text: string;
}

export interface AwkOptions {
  program: string;
  assigns: [string, string][];
  fs: string | null;
  operands: string[];
}

class Interp {
  private readonly globals = new Map<string, V | AwkArray>();
  private record = "";
  private fields: string[] | null = [];
  private recordFS = " ";
  private readonly ranges: boolean[];
  private readonly regexes = new Map<string, GrepRegex>();
  private elements = 0;
  private steps = 0;
  private charged = 0;
  private nextCheck = 1024;
  private readonly meter: RegexMeter;
  readonly out: TextOutput;
  private phase: "begin" | "main" | "end" = "begin";
  exitCode: number | null = null;
  readonly errors: string[] = [];

  constructor(
    private readonly ctx: CommandContext,
    private readonly items: Item[],
  ) {
    this.out = new TextOutput(ctx, "awk");
    this.meter = new RegexMeter(ctx, textWorkNotice("awk"));
    this.ranges = items.map(() => false);
    const g = this.globals;
    for (const [k, v] of Object.entries({ FS: " ", OFS: " ", ORS: "\n", RS: "\n", SUBSEP: "\x1c", CONVFMT: "%.6g", OFMT: "%.6g", FILENAME: "" })) g.set(k, v);
    for (const [k, v] of Object.entries({ NR: 0, FNR: 0, RSTART: 0, RLENGTH: -1 })) g.set(k, v);
    const environ: AwkArray = new Map();
    for (const name of ctx.session.exported) {
      const v = ctx.session.env.get(name);
      if (v !== undefined) environ.set(name, this.input(v));
    }
    g.set("ENVIRON", environ);
  }

  // ——— coût

  private tick(n = 1): void {
    this.steps += n;
    if (this.steps >= this.nextCheck) this.checkpoint();
  }

  private checkpoint(): void {
    if (this.steps > MAX_AWK_STEPS) throw new AwkError(STEPS_MESSAGE);
    checkBudget(this.ctx);
    const units = Math.floor(this.steps / STEPS_PER_UNIT) - this.charged;
    if (units > 0) {
      this.charged += units;
      if (!spendWork(this.ctx, units)) throw new AwkError(textWorkNotice("awk"));
    }
    this.nextCheck = this.steps + 1024;
  }

  /** Chaîne produite : bornée et comptée. */
  private made(s: string): string {
    if (s.length > MAX_AWK_STRING) throw new AwkError(STRING_MESSAGE);
    if (s.length >= CHARS_PER_STEP) this.tick(Math.floor(s.length / CHARS_PER_STEP));
    return s;
  }

  // ——— erreurs

  fatal(message: string): AwkError {
    const where = this.phase === "main" ? `(FILENAME=${this.str(this.globals.get("FILENAME") as V) || "-"} FNR=${this.str(this.globals.get("FNR") as V)}) ` : "";
    return new AwkError(`awk: cmd. line:1: ${where}fatal: ${message}`);
  }

  // ——— conversions

  /** Valeur numérique ; un texte est parcouru jusqu'à la fin de son nombre (compté). */
  private num(v: V): number {
    if (typeof v !== "string") return toNum(v);
    const m = scanNumber(v);
    if (m.end >= CHARS_PER_STEP) this.tick(Math.floor(m.end / CHARS_PER_STEP));
    return m.n ?? 0;
  }

  /** Valeur d'un texte de l'entrée (champ, élément de `split`, `-v`) ; le texte parcouru est compté. */
  private input(s: string): V {
    const r = scanInput(s);
    if (r.scanned >= CHARS_PER_STEP) this.tick(Math.floor(r.scanned / CHARS_PER_STEP));
    return r.v;
  }

  str(v: V): string {
    if (typeof v === "string") return v;
    if (v === undefined) return "";
    if (v instanceof StrNum) return v.s;
    return numToStr(v, this.scalarStr("CONVFMT"), (f, a) => this.format(f, a));
  }

  private outStr(v: V): string {
    if (typeof v === "number" && !Number.isInteger(v)) return numToStr(v, this.scalarStr("OFMT"), (f, a) => this.format(f, a));
    return this.str(v);
  }

  private scalarStr(name: string): string {
    const v = this.globals.get(name);
    return v instanceof Map ? "" : this.str(v);
  }

  // ——— variables, tableaux, champs

  private getVar(name: string): V {
    if (name === "NF") return this.nf();
    const v = this.globals.get(name);
    if (v instanceof Map) throw this.fatal(`attempt to use array \`${name}' in a scalar context`);
    return v;
  }

  private setVar(name: string, v: V): void {
    if (name === "NF") return this.setNF(this.num(v));
    if (this.globals.get(name) instanceof Map) throw this.fatal(`attempt to use array \`${name}' in a scalar context`);
    this.globals.set(name, v);
  }

  private array(name: string): AwkArray {
    const v = this.globals.get(name);
    if (v instanceof Map) return v;
    if (v !== undefined || name === "NF") throw this.fatal(`attempt to use scalar \`${name}' as an array`);
    const a: AwkArray = new Map();
    this.globals.set(name, a);
    return a;
  }

  private addElement(): void {
    if (++this.elements > MAX_AWK_ELEMENTS) throw new AwkError(ELEMENTS_MESSAGE);
  }

  private key(subs: Expr[]): string {
    if (subs.length === 1) return this.made(this.str(this.eval(subs[0])));
    const sep = this.scalarStr("SUBSEP");
    let k = "";
    subs.forEach((s, n) => {
      k = this.made(n === 0 ? this.str(this.eval(s)) : k + sep + this.str(this.eval(s)));
    });
    return k;
  }

  setRecord(s: string): void {
    this.record = s;
    this.fields = null;
    this.recordFS = this.scalarStr("FS");
  }

  private split(): string[] {
    if (this.fields === null) {
      this.fields = this.splitWith(this.record, this.recordFS, this.paragraphMode());
      this.tick(this.fields.length);
    }
    return this.fields;
  }

  private paragraphMode(): boolean {
    return this.scalarStr("RS") === "";
  }

  /** Découpe `s` selon `fs` (règles de `FS` : espace, un caractère, vide ou expression régulière). */
  private splitWith(s: string, fs: string, paragraph: boolean): string[] {
    if (s === "") return [];
    this.tick(Math.floor(s.length / CHARS_PER_STEP));
    if (fs === " ") {
      const out: string[] = [];
      let i = 0;
      while (i < s.length) {
        while (i < s.length && isSpace(s.charCodeAt(i))) i++;
        if (i >= s.length) break;
        const start = i;
        while (i < s.length && !isSpace(s.charCodeAt(i))) i++;
        out.push(s.slice(start, i));
      }
      return out;
    }
    if (fs === "") return Array.from(s);
    if (fs.length === 1) {
      if (!paragraph) return s.split(fs);
      return s.split("\n").flatMap((l) => l.split(fs));
    }
    return this.splitRegex(s, this.regex(paragraph ? `(${fs})|\n` : fs));
  }

  /** Découpe `s` aux correspondances de `re` (les correspondances vides ne séparent pas). */
  private splitRegex(s: string, re: GrepRegex): string[] {
    const find = this.meter.scanner(re, s);
    const out: string[] = [];
    let from = 0;
    let pos = 0;
    while (pos <= s.length) {
      const m = find(pos);
      if (!m) break;
      if (m.end === m.start) {
        pos = m.start + 1;
        continue;
      }
      out.push(s.slice(from, m.start));
      from = pos = m.end;
    }
    out.push(s.slice(from));
    return out;
  }

  private nf(): number {
    return this.split().length;
  }

  private setNF(n: number): void {
    const want = Math.trunc(n);
    if (want < 0) throw this.fatal(`NF set to negative value`);
    const f = this.split();
    this.tick(Math.abs(want - f.length));
    if (want > f.length) for (let k = f.length; k < want; k++) f.push("");
    else f.length = want;
    this.rebuild();
  }

  private rebuild(): void {
    const f = this.fields!;
    this.tick(f.length);
    this.record = this.made(f.join(this.scalarStr("OFS")));
  }

  private fieldIndex(v: V): number {
    const n = Math.trunc(this.num(v));
    if (!(n >= 0)) throw this.fatal(`attempt to access field ${n}`);
    return n;
  }

  private getField(i: number): V {
    if (i === 0) return this.input(this.record);
    const f = this.split();
    return i <= f.length ? this.input(f[i - 1]) : undefined;
  }

  private setField(i: number, v: V): void {
    const s = this.str(v);
    if (i === 0) return this.setRecord(s);
    const f = this.split();
    if (i > f.length) {
      this.tick(i - f.length);
      for (let k = f.length; k < i; k++) f.push("");
    }
    f[i - 1] = s;
    this.rebuild();
  }

  // ——— expressions régulières

  private regex(src: string): GrepRegex {
    const hit = this.regexes.get(src);
    if (hit) return hit;
    this.tick(COMPILE_STEPS);
    let re: GrepRegex;
    try {
      re = compileTool(src, "E");
    } catch (e) {
      if (!(e instanceof RegexError)) throw e;
      throw this.fatal(`${e.message}: /${src}/`);
    }
    if (this.regexes.size >= REGEX_CACHE) this.regexes.clear();
    this.regexes.set(src, re);
    return re;
  }

  /** Expression régulière d'un argument : littérale `/…/`, sinon le texte de la valeur (dynamique). */
  private regexOf(e: Expr): GrepRegex {
    return e.k === "re" ? this.regex(e.src) : this.regex(this.str(this.eval(e)));
  }

  // ——— affectation

  private assign(t: LValue, v: V): V {
    if (t.k === "var") this.setVar(t.name, v);
    else if (t.k === "idx") {
      const a = this.array(t.name);
      const k = this.key(t.subs);
      if (!a.has(k)) this.addElement();
      a.set(k, v);
    } else this.setField(this.fieldIndex(this.eval(t.e)), v);
    return v;
  }

  private read(t: LValue): V {
    return this.eval(t);
  }

  // ——— évaluation

  eval(e: Expr): V {
    this.tick();
    switch (e.k) {
      case "num":
        return e.v;
      case "str":
        return e.v;
      case "re":
        return this.meter.first(this.regex(e.src), this.record) !== null ? 1 : 0;
      case "var":
        return this.getVar(e.name);
      case "idx": {
        const a = this.array(e.name);
        const k = this.key(e.subs);
        if (!a.has(k)) {
          // Lire un élément le crée (comme awk).
          this.addElement();
          a.set(k, undefined);
        }
        return a.get(k);
      }
      case "field":
        return this.getField(this.fieldIndex(this.eval(e.e)));
      case "group":
        return this.eval(e.e);
      case "assign": {
        if (e.op === "=") return this.assign(e.target, this.eval(e.e));
        const right = this.num(this.eval(e.e));
        const left = this.num(this.read(e.target));
        return this.assign(e.target, this.arith(e.op.slice(0, -1), left, right));
      }
      case "cond":
        return truthy(this.eval(e.c)) ? this.eval(e.a) : this.eval(e.b);
      case "and":
        return truthy(this.eval(e.a)) && truthy(this.eval(e.b)) ? 1 : 0;
      case "or":
        return truthy(this.eval(e.a)) || truthy(this.eval(e.b)) ? 1 : 0;
      case "in": {
        const a = this.array(e.name);
        const k = e.subs.length === 1 ? this.made(this.str(this.eval(e.subs[0]))) : this.key(e.subs);
        return a.has(k) ? 1 : 0;
      }
      case "match": {
        const s = this.str(this.eval(e.a));
        const found = this.meter.first(this.regexOf(e.re), s) !== null;
        return found !== e.neg ? 1 : 0;
      }
      case "cmp":
        return this.compare(e.op, this.eval(e.a), this.eval(e.b)) ? 1 : 0;
      case "concat":
        return this.made(this.str(this.eval(e.a)) + this.str(this.eval(e.b)));
      case "bin":
        return this.arith(e.op, this.num(this.eval(e.a)), this.num(this.eval(e.b)));
      case "unary": {
        const v = this.eval(e.e);
        if (e.op === "!") return truthy(v) ? 0 : 1;
        return e.op === "-" ? -this.num(v) : this.num(v);
      }
      case "incdec": {
        const old = this.num(this.read(e.target));
        const now = e.op === "++" ? old + 1 : old - 1;
        this.assign(e.target, now);
        return e.prefix ? now : old;
      }
      case "call":
        return this.call(e.name, e.args);
    }
  }

  private arith(op: string, a: number, b: number): number {
    switch (op) {
      case "+":
        return a + b;
      case "-":
        return a - b;
      case "*":
        return a * b;
      case "/":
        if (b === 0) throw this.fatal("division by zero attempted");
        return a / b;
      case "%":
        if (b === 0) throw this.fatal("division by zero attempted in `%'");
        return a % b;
      default:
        return a ** b;
    }
  }

  private compare(op: string, a: V, b: V): boolean {
    let c: number;
    if (isNumeric(a) && isNumeric(b)) {
      const x = this.num(a);
      const y = this.num(b);
      c = x < y ? -1 : x > y ? 1 : x === y ? 0 : NaN;
    } else {
      const x = this.str(a);
      const y = this.str(b);
      this.tick(Math.floor(Math.min(x.length, y.length) / CHARS_PER_STEP));
      c = x < y ? -1 : x > y ? 1 : 0;
    }
    switch (op) {
      case "<":
        return c < 0;
      case "<=":
        return c <= 0;
      case ">":
        return c > 0;
      case ">=":
        return c >= 0;
      case "==":
        return c === 0;
      default:
        return c !== 0;
    }
  }

  // ——— fonctions prédéfinies

  private call(name: string, args: Expr[]): V {
    const num = (k: number) => this.num(this.eval(args[k]));
    const text = (k: number) => this.str(this.eval(args[k]));
    switch (name) {
      case "length": {
        if (args.length === 0) return this.record.length;
        const a = args[0];
        if (a.k === "var" && this.globals.get(a.name) instanceof Map) return (this.globals.get(a.name) as AwkArray).size;
        return text(0).length;
      }
      case "substr": {
        const s = text(0);
        const m = Math.round(num(1));
        const to = args.length > 2 ? m + Math.round(num(2)) - 1 : s.length;
        const start = Math.max(m, 1);
        const end = Math.min(to, s.length);
        if (!(end >= start)) return "";
        return this.made(s.slice(start - 1, end));
      }
      case "index": {
        const s = text(0);
        const t = text(1);
        this.tick(Math.floor(s.length / CHARS_PER_STEP));
        return t === "" ? 0 : s.indexOf(t) + 1;
      }
      case "split": {
        const s = text(0);
        const target = args[1] as Extract<Expr, { k: "var" }>;
        const sep = args.length > 2 ? args[2] : null;
        let pieces: string[];
        if (sep && sep.k === "re") pieces = this.regexSplit(s, sep.src);
        else {
          const fs = sep ? this.str(this.eval(sep)) : this.scalarStr("FS");
          pieces = this.splitWith(s, fs, false);
        }
        const a = this.array(target.name);
        this.elements -= a.size;
        a.clear();
        this.tick(pieces.length);
        pieces.forEach((p, k) => {
          this.addElement();
          a.set(String(k + 1), this.input(p));
        });
        return pieces.length;
      }
      case "tolower":
        return this.made(text(0).toLowerCase());
      case "toupper":
        return this.made(text(0).toUpperCase());
      case "sprintf": {
        const fmt = text(0);
        return this.made(this.format(fmt, args.slice(1).map((a) => this.eval(a))));
      }
      case "sub":
      case "gsub":
        return this.substitute(args, name === "gsub");
      case "match": {
        const s = text(0);
        const m = this.meter.first(this.regexOf(args[1]), s);
        this.globals.set("RSTART", m ? m.start + 1 : 0);
        this.globals.set("RLENGTH", m ? m.end - m.start : -1);
        return m ? m.start + 1 : 0;
      }
      case "int":
        return Math.trunc(num(0));
      case "sqrt":
        return Math.sqrt(num(0));
      case "exp":
        return Math.exp(num(0));
      case "log":
        return Math.log(num(0));
      case "sin":
        return Math.sin(num(0));
      case "cos":
        return Math.cos(num(0));
      default:
        return Math.atan2(num(0), num(1));
    }
  }

  private regexSplit(s: string, src: string): string[] {
    if (s === "") return [];
    this.tick(Math.floor(s.length / CHARS_PER_STEP));
    return this.splitRegex(s, this.regex(src));
  }

  /** `sub`/`gsub` : `&` = le texte trouvé, `\&` = `&`, `\\` = `\`. */
  private substitute(args: Expr[], global: boolean): number {
    const re = this.regexOf(args[0]);
    const repl = this.str(this.eval(args[1]));
    const target: LValue = (args[2] as LValue | undefined) ?? { k: "field", e: { k: "num", v: 0, d: 1 }, d: 2 };
    const s = this.str(this.read(target));
    const find = this.meter.scanner(re, s);
    let out = "";
    let copyFrom = 0;
    let pos = 0;
    let prevEnd = -1;
    let count = 0;
    while (pos <= s.length) {
      const m = find(pos);
      if (!m) break;
      if (m.start === m.end && m.start === prevEnd) {
        pos = m.start + 1;
        continue;
      }
      count++;
      let piece = s.slice(copyFrom, m.start);
      const matched = s.slice(m.start, m.end);
      for (let k = 0; k < repl.length; k++) {
        const c = repl[k];
        if (c === "\\" && (repl[k + 1] === "&" || repl[k + 1] === "\\")) piece += repl[++k];
        else if (c === "&") piece += matched;
        else piece += c;
      }
      out += this.made(piece);
      if (out.length > MAX_AWK_STRING) throw new AwkError(STRING_MESSAGE);
      copyFrom = m.end;
      prevEnd = m.end;
      if (!global) break;
      pos = m.end > m.start ? m.end : m.end + 1;
    }
    if (count > 0) {
      const rest = s.slice(copyFrom);
      if (out.length + rest.length > MAX_AWK_STRING) throw new AwkError(STRING_MESSAGE);
      this.tick(Math.floor(rest.length / CHARS_PER_STEP));
      this.assign(target, out + rest);
    }
    return count;
  }

  /** `printf`/`sprintf` de C (`%c %d %i %o %u %x %X %e %E %f %F %g %G %s %%`, largeur, précision, `*`). */
  format(fmt: string, values: V[]): string {
    let out = "";
    let used = 0;
    const next = (): V => {
      if (used >= values.length) throw this.fatal("not enough arguments to satisfy format string");
      return values[used++];
    };
    const spec = /%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?([cdiouxXeEfFgGs%])/y;
    let i = 0;
    while (i < fmt.length) {
      const k = fmt.indexOf("%", i);
      if (k === -1) {
        out += fmt.slice(i);
        break;
      }
      out += fmt.slice(i, k);
      spec.lastIndex = k;
      const m = spec.exec(fmt);
      if (!m) {
        out += "%";
        i = k + 1;
        continue;
      }
      i = spec.lastIndex;
      const [, flagSpec, widthSpec, precSpec, conv] = m;
      let flags = flagSpec;
      if (conv === "%") {
        out += "%";
        continue;
      }
      let width = widthSpec === "*" ? Math.trunc(this.num(next())) : Number(widthSpec ?? 0);
      if (width < 0) {
        flags += "-";
        width = -width;
      }
      let prec: number | undefined;
      if (precSpec !== undefined) {
        const p = precSpec === "*" ? Math.trunc(this.num(next())) : Number(precSpec || "0");
        prec = p < 0 ? undefined : p;
      }
      if (width > MAX_AWK_STRING || (prec ?? 0) > MAX_AWK_STRING) throw new AwkError(STRING_MESSAGE);
      const v = next();
      let piece: string;
      if (conv === "s") {
        const s = this.str(v);
        piece = prec !== undefined ? s.slice(0, prec) : s;
      } else if (conv === "c") {
        if (typeof v === "number" || v instanceof StrNum) {
          const n = Math.trunc(this.num(v));
          piece = n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
        } else piece = this.str(v).slice(0, 1);
      } else if ("diouxX".includes(conv)) {
        const n = this.num(v);
        piece = Number.isFinite(n) ? formatInteger(conv === "i" ? "d" : conv, BigInt(Math.trunc(n)), flags, width, prec) : formatFloat("f", n, flags, width, 0);
      } else piece = formatFloat(conv, this.num(v), flags, width, prec);
      if (piece.length < width) piece = flags.includes("-") ? piece.padEnd(width, " ") : piece.padStart(width, " ");
      out += piece;
      if (out.length > MAX_AWK_STRING) throw new AwkError(STRING_MESSAGE);
    }
    return out;
  }

  // ——— instructions

  private emit(s: string): void {
    if (!this.out.add(s)) throw new AwkHalt();
  }

  private exec(st: Stmt): Flow {
    this.tick();
    switch (st.k) {
      case "print": {
        let s = "";
        if (st.args.length === 0) s = this.record;
        else {
          const ofs = this.scalarStr("OFS");
          st.args.forEach((a, k) => {
            s = this.made(k === 0 ? this.outStr(this.eval(a)) : s + ofs + this.outStr(this.eval(a)));
          });
        }
        this.emit(this.made(s + this.scalarStr("ORS")));
        return Flow.Normal;
      }
      case "printf": {
        const fmt = this.str(this.eval(st.args[0]));
        this.emit(this.made(this.format(fmt, st.args.slice(1).map((a) => this.eval(a)))));
        return Flow.Normal;
      }
      case "expr":
        this.eval(st.e);
        return Flow.Normal;
      case "if":
        if (truthy(this.eval(st.c))) return this.exec(st.t);
        return st.f ? this.exec(st.f) : Flow.Normal;
      case "while":
        while (truthy(this.eval(st.c))) {
          const r = this.exec(st.body);
          if (r === Flow.Break) break;
          if (r === Flow.Next || r === Flow.Exit) return r;
        }
        return Flow.Normal;
      case "do":
        do {
          const r = this.exec(st.body);
          if (r === Flow.Break) break;
          if (r === Flow.Next || r === Flow.Exit) return r;
        } while (truthy(this.eval(st.c)));
        return Flow.Normal;
      case "for":
        if (st.init) this.eval(st.init);
        for (;;) {
          if (st.c && !truthy(this.eval(st.c))) break;
          const r = this.exec(st.body);
          if (r === Flow.Break) break;
          if (r === Flow.Next || r === Flow.Exit) return r;
          if (st.step) this.eval(st.step);
        }
        return Flow.Normal;
      case "forin": {
        const a = this.array(st.arr);
        const keys = [...a.keys()];
        this.tick(keys.length);
        for (const k of keys) {
          if (!a.has(k)) continue;
          this.assign(st.v, this.input(k));
          const r = this.exec(st.body);
          if (r === Flow.Break) break;
          if (r === Flow.Next || r === Flow.Exit) return r;
        }
        return Flow.Normal;
      }
      case "block":
        for (const s of st.body) {
          const r = this.exec(s);
          if (r !== Flow.Normal) return r;
        }
        return Flow.Normal;
      case "next":
        if (this.phase !== "main") throw new AwkError(`awk: cmd. line:1: fatal: \`next' used in ${this.phase === "begin" ? "BEGIN" : "END"} action`);
        return Flow.Next;
      case "exit":
        this.exitCode = st.e ? Math.trunc(this.num(this.eval(st.e))) & 0xff : (this.exitCode ?? 0);
        return Flow.Exit;
      case "break":
        return Flow.Break;
      case "continue":
        return Flow.Continue;
      case "delete": {
        const a = this.array(st.name);
        if (st.subs === null) {
          this.elements -= a.size;
          a.clear();
        } else {
          const k = this.key(st.subs);
          if (a.delete(k)) this.elements--;
        }
        return Flow.Normal;
      }
    }
  }

  private runAction(action: Stmt[] | null): Flow {
    if (action === null) {
      this.emit(this.made(this.record + this.scalarStr("ORS")));
      return Flow.Normal;
    }
    for (const s of action) {
      const r = this.exec(s);
      if (r === Flow.Next || r === Flow.Exit) return r;
    }
    return Flow.Normal;
  }

  /** Règles d'un enregistrement ; `Flow.Exit` si `exit` a été exécuté. */
  private runMain(): Flow {
    for (let k = 0; k < this.items.length; k++) {
      const item = this.items[k];
      if (item.kind !== "main") continue;
      let hit: boolean;
      if (item.pattern === null) hit = true;
      else if (item.pattern2 === null) hit = truthy(this.eval(item.pattern));
      else if (this.ranges[k]) {
        if (truthy(this.eval(item.pattern2))) this.ranges[k] = false;
        hit = true;
      } else if (truthy(this.eval(item.pattern))) {
        this.ranges[k] = !truthy(this.eval(item.pattern2));
        hit = true;
      } else hit = false;
      if (!hit) continue;
      const r = this.runAction(item.action);
      if (r === Flow.Next) return Flow.Normal;
      if (r === Flow.Exit) return Flow.Exit;
    }
    return Flow.Normal;
  }

  /** Enregistrements d'une entrée selon `RS` (relu à chaque enregistrement) ; `Flow.Exit` à `exit`. */
  private readRecords(input: Input): Flow {
    const text = input.text;
    this.globals.set("FILENAME", input.name);
    this.globals.set("FNR", 0);
    let pos = 0;
    for (;;) {
      const rs = this.scalarStr("RS");
      let rec: string;
      if (rs === "") {
        while (pos < text.length && text[pos] === "\n") pos++;
        if (pos >= text.length) break;
        const k = text.indexOf("\n\n", pos);
        rec = k === -1 ? text.slice(pos).replace(/\n$/, "") : text.slice(pos, k);
        pos = k === -1 ? text.length : k + 2;
      } else {
        if (rs.length > 1) throw new AwkError("awk: (CyberLab) RS de plusieurs caractères (expression régulière) n'est pas simulé.");
        if (pos >= text.length) break;
        const k = text.indexOf(rs, pos);
        rec = k === -1 ? text.slice(pos) : text.slice(pos, k);
        pos = k === -1 ? text.length : k + 1;
      }
      this.tick();
      this.globals.set("NR", this.num(this.globals.get("NR") as V) + 1);
      this.globals.set("FNR", this.num(this.globals.get("FNR") as V) + 1);
      this.setRecord(rec);
      if (this.runMain() === Flow.Exit) return Flow.Exit;
    }
    return Flow.Normal;
  }

  private assignOperand(op: string): void {
    const eq = op.indexOf("=");
    this.setVar(op.slice(0, eq), this.input(unescapeAwk(op.slice(eq + 1))));
  }

  /** Programme entier : BEGIN, enregistrements des entrées, END. */
  run(o: AwkOptions): void {
    if (o.fs !== null) this.globals.set("FS", o.fs);
    for (const [name, value] of o.assigns) this.setVar(name, this.input(unescapeAwk(value)));
    const argv: AwkArray = new Map([["0", "awk"]]);
    o.operands.forEach((op, k) => argv.set(String(k + 1), this.input(op)));
    this.globals.set("ARGV", argv);
    this.globals.set("ARGC", o.operands.length + 1);

    let exited = false;
    this.phase = "begin";
    for (const item of this.items) {
      if (item.kind !== "begin") continue;
      if (this.runAction(item.action) === Flow.Exit) {
        exited = true;
        break;
      }
    }
    if (!exited && this.items.some((i) => i.kind !== "begin")) {
      this.phase = "main";
      this.readAll(o.operands);
    }
    this.phase = "end";
    // Après `exit` dans BEGIN ou une règle, les règles END s'exécutent quand même (exit dans END arrête tout).
    for (const item of this.items) {
      if (item.kind !== "end") continue;
      if (this.runAction(item.action) === Flow.Exit) break;
    }
  }

  private readAll(operands: string[]): Flow {
    const isAssign = (op: string) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(op);
    const files = operands.filter((op) => !isAssign(op));
    if (files.length > MAX_FILE_ARGS) throw new AwkError(tooManyArgs("awk").stderr as string, 126);
    let total = 0;
    let stdinUsed = false;
    const list = files.length === 0 ? [...operands, "-"] : operands;
    for (const op of list) {
      checkBudget(this.ctx);
      if (isAssign(op)) {
        this.assignOperand(op);
        continue;
      }
      if (total >= MAX_INPUT) {
        this.errors.push(INPUT_LIMIT_NOTICE);
        break;
      }
      let input: Input;
      if (op === "-") {
        input = { name: "", text: stdinUsed ? "" : this.ctx.stdin };
        stdinUsed = true;
      } else {
        try {
          input = { name: op, text: readFile(this.ctx, op).content };
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
          if (e.code === "EISDIR") {
            this.errors.push(`awk: warning: command line argument \`${op}' is a directory: skipped`);
            continue;
          }
          throw new AwkError(`awk: fatal: cannot open file \`${op}' for reading: ${vfsMessage(e.code)}`);
        }
      }
      if (!chargeText(this.ctx, input.text.length)) throw new AwkError(textWorkNotice("awk"));
      total += input.text.length;
      if (this.readRecords(input) === Flow.Exit) return Flow.Exit;
    }
    return Flow.Normal;
  }
}

// ———————————————————————————————————————— options et commande

const USAGE = "Usage: awk [POSIX or GNU style options] -f progfile [--] file ...\nUsage: awk [POSIX or GNU style options] [--] 'program' file ...";

/** Message de gawk pour une erreur de syntaxe : la ligne du programme et un `^` sous l'erreur. */
function syntaxMessage(src: string, e: AwkSyntaxError): string {
  const before = src.slice(0, e.pos);
  const lineNo = before.split("\n").length;
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEnd = src.indexOf("\n", e.pos);
  const text = src.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const col = e.pos - lineStart;
  const prefix = `awk: cmd. line:${lineNo}: `;
  if (e.message !== "syntax error") return `${prefix}${e.message}`;
  return `${prefix}${text}\n${prefix}${" ".repeat(Math.max(0, col))}^ syntax error`;
}

function parseArgs(ctx: CommandContext): { o: AwkOptions; progFiles: string[] } | CommandResult {
  const args = ctx.argv.slice(1);
  const o: AwkOptions = { program: "", assigns: [], fs: null, operands: [] };
  const progFiles: string[] = [];
  let i = 0;
  const value = (a: string): string | null => (a.length > 2 ? a.slice(2) : (args[++i] ?? null));
  const missing = (flag: string): CommandResult => ({ stdout: "", stderr: `awk: option requires an argument -- ${flag}\n${USAGE}`, exitCode: 2 });
  const setFs = (v: string) => {
    o.fs = v === "t" ? "\t" : unescapeAwk(v);
  };
  const addAssign = (v: string): CommandResult | null => {
    const eq = v.indexOf("=");
    if (eq <= 0 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.slice(0, eq))) {
      return { stdout: "", stderr: `awk: \`${v}' argument to \`-v' not in \`var=value' form\n${USAGE}`, exitCode: 2 };
    }
    o.assigns.push([v.slice(0, eq), v.slice(eq + 1)]);
    return null;
  };
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      i++;
      break;
    }
    if (!a.startsWith("-") || a === "-") break;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a : a.slice(0, eq);
      const v = eq === -1 ? args[++i] : a.slice(eq + 1);
      if (!["--field-separator", "--assign", "--file"].includes(name)) return unsupportedOption("awk", name);
      if (v === undefined) return missing(name);
      if (name === "--field-separator") setFs(v);
      else if (name === "--assign") {
        const err = addAssign(v);
        if (err) return err;
      } else progFiles.push(v);
      continue;
    }
    const flag = a[1];
    if (flag === "F" || flag === "v" || flag === "f") {
      const v = value(a);
      if (v === null) return missing(flag);
      if (flag === "F") setFs(v);
      else if (flag === "v") {
        const err = addAssign(v);
        if (err) return err;
      } else progFiles.push(v);
      continue;
    }
    return unsupportedOption("awk", `-${flag}`);
  }
  if (progFiles.length === 0) {
    if (i >= args.length) return { stdout: "", stderr: USAGE, exitCode: 2 };
    o.program = args[i++];
  }
  o.operands = args.slice(i);
  return { o, progFiles };
}

function runAwk(ctx: CommandContext): CommandResult {
  const parsed = parseArgs(ctx);
  if ("exitCode" in parsed) return parsed;
  const { o, progFiles } = parsed;
  if (progFiles.length > 0) {
    const parts: string[] = [];
    for (const f of progFiles) {
      try {
        parts.push(readFile(ctx, f).content);
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        return { stdout: "", stderr: `awk: fatal: can't open source file \`${f}' for reading: ${vfsMessage(e.code)}`, exitCode: 2 };
      }
    }
    o.program = parts.join("\n");
  }
  if (o.program.length > MAX_AWK_PROGRAM) return { stdout: "", stderr: `awk: (CyberLab) programme limité à ${MAX_AWK_PROGRAM} caractères`, exitCode: 2 };
  if (!chargeText(ctx, o.program.length)) return { stdout: "", stderr: textWorkNotice("awk"), exitCode: 2 };
  let items: Item[];
  try {
    items = parseProgram(o.program);
  } catch (e) {
    if (e instanceof AwkSyntaxError) return { stdout: "", stderr: syntaxMessage(o.program, e), exitCode: e.message.startsWith("fatal:") ? 2 : 1 };
    if (e instanceof AwkUnsupported) return { stdout: "", stderr: e.message, exitCode: 2 };
    throw e;
  }
  const interp = new Interp(ctx, items);
  let errorCode: number | null = null;
  try {
    interp.run(o);
  } catch (e) {
    if (e instanceof AwkError) {
      interp.errors.push(e.message);
      errorCode = e.code;
    } else if (e instanceof RegexAbort) {
      interp.errors.push(e.stopped ? e.message : `awk: ${e.message}`);
      errorCode = 2;
    } else if (!(e instanceof AwkHalt)) throw e;
  }
  const errors = [...interp.errors, ...interp.out.notice()];
  const exitCode = errorCode ?? (interp.out.stopped ? 2 : (interp.exitCode ?? 0));
  return { stdout: interp.out.text(), stderr: errors.join("\n"), exitCode };
}

export const awk: Command = {
  name: "awk",
  summary: "Traite un texte colonne par colonne (extraire, filtrer, compter, additionner).",
  manual: lines([
    "awk [options] 'programme' [fichier...]",
    "",
    "À quoi ça sert : découper chaque ligne en colonnes ($1, $2… ; $0 = la ligne entière, NF = nombre",
    "de colonnes, NR = numéro de ligne) et agir dessus. Un programme est une suite de « motif { action } ».",
    "",
    "Options :",
    "  -F sep      séparateur de colonnes (défaut : espaces)   Exemple : awk -F: '{print $1}' /etc/passwd",
    "  -v n=val    définit une variable avant de commencer      Exemple : awk -v seuil=100 '$2>seuil'",
    "  -f fichier  lit le programme dans un fichier",
    "",
    "Motifs : /regex/, une condition ($3 >= 1000, NR%2==0), BEGIN (avant), END (après), a,b (plage).",
    "Actions : print, printf, variables, tableaux (c[$1]++), if/else, while, for, for (k in tableau),",
    "next, exit. Fonctions : length, substr, index, split, tolower, toupper, sprintf, sub, gsub, match, int.",
    "",
    "Exemples :",
    "  awk -F: '$3 >= 1000 {print $1}' /etc/passwd            comptes « humains »",
    "  awk '{c[$1]++} END {for (ip in c) print c[ip], ip}' access.log | sort -rn | head -3",
    "  awk '{s += $5} END {print s}' fichier                   somme d'une colonne",
    "  awk 'NR%2==0' fichier                                   une ligne sur deux",
    "  awk '{printf \"%-15s %5d\\n\", $1, $2}' fichier           colonnes alignées",
    "",
    "Limites dans CyberLab : au plus 1 000 000 instructions par commande ; non simulés : getline, system(),",
    "les fonctions définies (function), print > fichier ou | commande, rand().",
  ]),
  run: runAwk,
};

export const awkCommands: Command[] = [awk];
