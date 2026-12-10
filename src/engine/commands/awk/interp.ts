import { VfsError, vfsMessage } from "../../world/vfs";
import { formatFloat, formatInteger } from "../printfmt";
import { checkBudget, INPUT_LIMIT_NOTICE, MAX_FILE_ARGS, MAX_INPUT, spendWork, tooManyArgs } from "../limits";
import { compileTool, RegexError, RegexMeter, type GrepRegex } from "../regex";
import { chargeText, readFile, TextOutput, textWorkNotice } from "../textio";
import type { CommandContext } from "../types";
import { unescapeAwk } from "./lexer";
import type { Expr, Item, LValue, Stmt } from "./parser";
import { isNumeric, isSpace, parseRepl, scanInput, scanNumber, StrNum, toNum, truthy, type AwkArray, type V } from "./values";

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

/** Erreur qui arrête awk : message complet, code. */
export class AwkError extends Error {
  constructor(
    message: string,
    readonly code = 2,
  ) {
    super(message);
  }
}

/** Sortie pleine ou travail épuisé : awk s'arrête sans autre message. */
export class AwkHalt extends Error {}

/** Suite d'une instruction : normale, `break`, `continue`, `next`, `exit`. */
const Flow = { Normal: 0, Break: 1, Continue: 2, Next: 3, Exit: 4 } as const;
type Flow = (typeof Flow)[keyof typeof Flow];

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

export class Interp {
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
  /** Conversion d'un nombre par `CONVFMT`/`OFMT` en cours (pas de récursion). */
  private converting = false;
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
    return this.numStr(v, "CONVFMT");
  }

  private outStr(v: V): string {
    if (typeof v === "number" && !Number.isInteger(v)) return this.numStr(v, "OFMT");
    return this.str(v);
  }

  /**
   * Texte d'un nombre : entier exact s'il est entier, sinon mis en forme par `CONVFMT` ou `OFMT`, comme
   * gawk : la valeur de la variable est le format (un nombre y est d'abord converti avec `%.6g`). Un
   * format qui convertirait à nouveau le nombre en texte (`%s`) utilise `%.6g` : jamais de récursion.
   */
  private numStr(n: number, fmtVar: "CONVFMT" | "OFMT"): string {
    if (Number.isInteger(n)) return Math.abs(n) < 1e16 ? String(n) : BigInt(n).toString();
    if (!Number.isFinite(n)) return Number.isNaN(n) ? "-nan" : n > 0 ? "+inf" : "-inf";
    const raw = this.globals.get(fmtVar);
    let fmt: string;
    if (typeof raw === "number") fmt = Number.isInteger(raw) ? String(raw) : formatFloat("g", raw, "", 0, 6);
    else fmt = raw instanceof Map || raw === undefined ? "" : raw instanceof StrNum ? raw.s : raw;
    if (fmt === "%.6g" || this.converting) return formatFloat("g", n, "", 0, 6);
    this.converting = true;
    try {
      return this.made(this.format(fmt, [n]));
    } finally {
      this.converting = false;
    }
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
    // Un champ par unité UTF-16, comme `length` et `substr` (une seule règle de comptage).
    if (fs === "") return s.split("");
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
    const replText = this.str(this.eval(args[1]));
    this.tick(Math.floor(replText.length / CHARS_PER_STEP));
    const repl = parseRepl(replText);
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
      // Taille du morceau calculée avant de le construire : un remplacement qui amplifie est refusé.
      const matchLen = m.end - m.start;
      const size = m.start - copyFrom + repl.literal + repl.uses * matchLen;
      if (out.length + size > MAX_AWK_STRING) throw new AwkError(STRING_MESSAGE);
      this.tick(Math.floor(size / CHARS_PER_STEP));
      const matched = s.slice(m.start, m.end);
      out += s.slice(copyFrom, m.start);
      for (const part of repl.parts) out += part === null ? matched : part;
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
      // Largeur et précision coûtent le texte qu'elles peuvent produire, avant de le produire.
      this.tick(Math.floor((width + (prec ?? 0)) / CHARS_PER_STEP));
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
        const n = Math.trunc(this.num(v));
        // Comme gawk : %d/%i écrivent l'entier exact ; %o %u %x %X hors de 64 bits passent en %g.
        const unsigned = !"di".includes(conv);
        if (!Number.isFinite(n) || (unsigned && (n >= 2 ** 64 || n < -(2 ** 63)))) piece = formatFloat("g", n, flags, width, prec);
        else piece = formatInteger(conv === "i" ? "d" : conv, BigInt(n), flags, width, prec);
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
      this.readAll(this.operandsFromArgv());
    }
    this.phase = "end";
    // Après `exit` dans BEGIN ou une règle, les règles END s'exécutent quand même (exit dans END arrête tout).
    for (const item of this.items) {
      if (item.kind !== "end") continue;
      if (this.runAction(item.action) === Flow.Exit) break;
    }
  }

  /** Opérandes tels que BEGIN les a laissés : `ARGV[1]` à `ARGV[ARGC-1]`, vides et supprimés sautés. */
  private operandsFromArgv(): string[] {
    const argv = this.array("ARGV");
    const argc = Math.trunc(this.num(this.getVar("ARGC")));
    const ops: string[] = [];
    for (let k = 1; k < argc; k++) {
      this.tick();
      const v = argv.get(String(k));
      if (v === undefined) continue;
      const op = this.str(v);
      if (op !== "") ops.push(op);
    }
    return ops;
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
