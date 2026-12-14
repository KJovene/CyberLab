/**
 * Arithmétique entière de `$((…))` (entiers signés de 64 bits, comme bash) : nombres décimaux, octaux
 * (`0…`) et hexadécimaux (`0x…`), variables, `+ - * / % **`, décalages, comparaisons, opérations bit à bit,
 * `! ~`, `&& ||`, `?:`, `,`, parenthèses. Les affectations (`=`, `+=`, `++`…) et les bases `b#n` ne sont
 * pas simulées : `ArithError` avec un message « (CyberLab) ».
 */

import { ReplayBudgetError } from "./budget";
import { limitText, MAX_ARITH_EVAL_DEPTH, MAX_ARITH_LENGTH, MAX_ARITH_LINE_WORK, MAX_ARITH_NESTING, MAX_ARITH_WORK } from "./limits";

export class ArithError extends Error {}
/** Borne dépassée (longueur, imbrication, travail) : arrête toute la ligne. */
export class ArithLimit extends ArithError {}

type Node =
  | { k: "num"; v: bigint }
  | { k: "var"; name: string }
  | { k: "un"; op: string; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node; at: number }
  | { k: "tern"; c: Node; a: Node; b: Node };

type Tok = { t: "num"; v: bigint; at: number } | { t: "name"; v: string; at: number } | { t: "op"; v: string; at: number };

const ASSIGN_MESSAGE = "(CyberLab) les affectations dans $((…)) ne sont pas simulées : écris plutôt i=$((i+1))";
const OPS3 = ["<<=", ">>="];
const OPS2 = ["**", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "++", "--"];
const OPS1 = "+-*/%<>&|^!~()?:,=";
const ASSIGNING = new Set([...OPS3, "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "++", "--", "="]);

const ZERO = BigInt(0);
const ONE = BigInt(1);
const SHIFT_MASK = BigInt(63);
const wrap = (v: bigint) => BigInt.asIntN(64, v);

function tokenize(expr: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^(0[xX][0-9A-Fa-f]+|[0-9]+)(#?)/.exec(expr.slice(i))!;
      if (m[2] === "#") throw new ArithError("(CyberLab) les bases « b#n » de $((…)) ne sont pas simulées");
      const text = m[1];
      let v: bigint;
      if (/^0[xX]/.test(text)) v = BigInt(text);
      else if (text.length > 1 && text.startsWith("0")) {
        if (/[89]/.test(text)) throw new ArithError(`${text}: value too great for base (error token is "${text}")`);
        v = BigInt(`0o${text.slice(1)}`);
      } else v = BigInt(text);
      toks.push({ t: "num", v: wrap(v), at: i });
      i += text.length;
      if (/[A-Za-z_]/.test(expr[i] ?? "")) throw new ArithError(`${expr}: value too great for base (error token is "${expr.slice(toks[toks.length - 1].at)}")`);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(expr.slice(i))!;
      toks.push({ t: "name", v: m[0], at: i });
      i += m[0].length;
      continue;
    }
    const op = [expr.slice(i, i + 3)].find((o) => OPS3.includes(o)) ?? [expr.slice(i, i + 2)].find((o) => OPS2.includes(o)) ?? (OPS1.includes(c) ? c : null);
    if (op === null) throw new ArithError(`${expr}: syntax error: invalid arithmetic operator (error token is "${expr.slice(i)}")`);
    if (ASSIGNING.has(op)) throw new ArithError(ASSIGN_MESSAGE);
    toks.push({ t: "op", v: op, at: i });
    i += op.length;
  }
  return toks;
}

/** Niveaux de priorité des opérateurs binaires, du plus faible au plus fort (`**` à part). */
const LEVELS = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", "<=", ">", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];

class Parser {
  private pos = 0;
  /** Imbrication courante (parenthèses, unaires, `**`, `?:`) : la pile JavaScript reste bornée. */
  private depth = 0;
  constructor(
    private readonly toks: Tok[],
    private readonly expr: string,
  ) {}

  private peek(): Tok | undefined {
    return this.toks[this.pos];
  }

  private rest(): string {
    const t = this.peek();
    return t ? this.expr.slice(t.at) : "";
  }

  private nested<T>(fn: () => T): T {
    if (++this.depth > MAX_ARITH_NESTING) throw new ArithLimit(limitText("niveau d'imbrication d'une expression $((…))", MAX_ARITH_NESTING));
    try {
      return fn();
    } finally {
      this.depth--;
    }
  }

  private isOp(v: string): boolean {
    const t = this.peek();
    return t?.t === "op" && t.v === v;
  }

  parse(): Node {
    if (this.toks.length === 0) return { k: "num", v: ZERO };
    const n = this.comma();
    if (this.peek()) throw new ArithError(`${this.expr}: syntax error in expression (error token is "${this.rest()}")`);
    return n;
  }

  private comma(): Node {
    let n = this.ternary();
    while (this.isOp(",")) {
      const at = this.peek()!.at;
      this.pos++;
      n = { k: "bin", op: ",", a: n, b: this.ternary(), at };
    }
    return n;
  }

  private ternary(): Node {
    const c = this.binary(0);
    if (!this.isOp("?")) return c;
    this.pos++;
    const a = this.nested(() => this.comma());
    if (!this.isOp(":")) throw new ArithError(`${this.expr}: expected \`:' for conditional expression (error token is "${this.rest()}")`);
    this.pos++;
    return { k: "tern", c, a, b: this.nested(() => this.ternary()) };
  }

  private binary(level: number): Node {
    if (level >= LEVELS.length) return this.power();
    let n = this.binary(level + 1);
    for (let t = this.peek(); t?.t === "op" && LEVELS[level].includes(t.v); t = this.peek()) {
      this.pos++;
      const at = this.peek()?.at ?? this.expr.length;
      n = { k: "bin", op: t.v, a: n, b: this.binary(level + 1), at };
    }
    return n;
  }

  private power(): Node {
    const a = this.unary();
    if (!this.isOp("**")) return a;
    this.pos++;
    const at = this.peek()?.at ?? this.expr.length;
    return { k: "bin", op: "**", a, b: this.nested(() => this.power()), at };
  }

  private unary(): Node {
    const t = this.peek();
    if (t?.t === "op" && ["+", "-", "!", "~"].includes(t.v)) {
      this.pos++;
      return { k: "un", op: t.v, a: this.nested(() => this.unary()) };
    }
    return this.primary();
  }

  private primary(): Node {
    const t = this.peek();
    if (!t) throw new ArithError(`${this.expr}: syntax error: operand expected (error token is "${this.expr.trimEnd().slice(-1)}")`);
    if (t.t === "num") {
      this.pos++;
      return { k: "num", v: t.v };
    }
    if (t.t === "name") {
      this.pos++;
      return { k: "var", name: t.v };
    }
    if (t.v === "(") {
      this.pos++;
      const n = this.nested(() => this.comma());
      if (!this.isOp(")")) throw new ArithError(`${this.expr}: missing \`)' (error token is "${this.rest()}")`);
      this.pos++;
      return n;
    }
    throw new ArithError(`${this.expr}: syntax error: operand expected (error token is "${this.rest()}")`);
  }
}

function pow(base: bigint, exp: bigint): bigint {
  let result = ONE;
  let b = base;
  let e = exp;
  while (e > ZERO) {
    if (e & ONE) result = wrap(result * b);
    b = wrap(b * b);
    e >>= ONE;
  }
  return result;
}

/** Travail partagé par toute l'évaluation d'un `$((…))` (variables comprises) et par la ligne. */
interface Work {
  done: number;
  /** Évaluations imbriquées en cours, variables comprises (`MAX_ARITH_EVAL_DEPTH`, Ruling P7-R23). */
  frames: number;
  line?: { used: number };
  shouldStop?: () => boolean;
}

function spend(work: Work, n: number): void {
  work.done += n;
  if (work.done > MAX_ARITH_WORK) {
    throw new ArithLimit(limitText("travail d'évaluation d'une expression $((…)) (caractères analysés, variables comprises)", MAX_ARITH_WORK));
  }
  if (work.line) {
    work.line.used += n;
    if (work.line.used > MAX_ARITH_LINE_WORK) {
      throw new ArithLimit(limitText("travail d'évaluation des expressions $((…)) d'une ligne", MAX_ARITH_LINE_WORK));
    }
  }
}

/**
 * Évalue `expr` ; `lookup` donne la valeur d'une variable (évaluée à son tour, comme bash). Le travail
 * (caractères analysés à tous les niveaux, variables évaluées) est borné pour l'expression (`MAX_ARITH_WORK`)
 * et pour la ligne (`line`, `MAX_ARITH_LINE_WORK`) ; `shouldStop` est consulté à chaque variable.
 */
export function evaluate(
  expr: string,
  lookup: (name: string) => string | undefined,
  opts: { line?: { used: number }; shouldStop?: () => boolean } = {},
): bigint {
  return evaluateIn(expr, lookup, 0, { done: 0, frames: 0, ...opts });
}

function evaluateIn(expr: string, lookup: (name: string) => string | undefined, depth: number, work: Work): bigint {
  if (depth > 16) throw new ArithError(`${expr}: expression recursion level exceeded`);
  if (expr.length > MAX_ARITH_LENGTH) throw new ArithLimit(limitText("nombre de caractères d'une expression $((…))", MAX_ARITH_LENGTH));
  spend(work, expr.length + 1);
  const tree = new Parser(tokenize(expr), expr).parse();
  const value = (name: string): bigint => {
    if (work.shouldStop?.()) throw new ReplayBudgetError();
    // Valeur brute bornée avant tout parcours (trim compris), et entièrement comptée.
    const raw = lookup(name) ?? "";
    if (raw.length > MAX_ARITH_LENGTH) throw new ArithLimit(limitText("nombre de caractères d'une expression $((…))", MAX_ARITH_LENGTH));
    const v = raw.trim();
    spend(work, raw.length - v.length);
    if (v === "") {
      spend(work, 1);
      return ZERO;
    }
    return evaluateIn(v, lookup, depth + 1, work);
  };
  const bool = (b: boolean) => (b ? ONE : ZERO);
  // Profondeur d'évaluation partagée par tous les niveaux de variables : la pile JavaScript reste bornée
  // de la même façon au navigateur et au rejeu.
  const ev = (n: Node): bigint => {
    if (++work.frames > MAX_ARITH_EVAL_DEPTH) {
      throw new ArithLimit(limitText("niveau d'imbrication de l'évaluation d'une expression $((…)) (variables comprises)", MAX_ARITH_EVAL_DEPTH));
    }
    try {
      return evNode(n);
    } finally {
      work.frames--;
    }
  };
  /** Opérateur binaire appliqué à `a` ; `right` évalue l'opérande droit (pas toujours : `&&`, `||`). */
  const apply = (n: Extract<Node, { k: "bin" }>, a: bigint, right: () => bigint): bigint => {
    if (n.op === "&&") return bool(a !== ZERO && right() !== ZERO);
    if (n.op === "||") return bool(a !== ZERO || right() !== ZERO);
    const b = right();
    switch (n.op) {
      case ",":
        return b;
      case "+":
        return wrap(a + b);
      case "-":
        return wrap(a - b);
      case "*":
        return wrap(a * b);
      case "/":
      case "%":
        if (b === ZERO) throw new ArithError(`${expr}: division by 0 (error token is "${expr.slice(n.at)}")`);
        return wrap(n.op === "/" ? a / b : a % b);
      case "**":
        if (b < ZERO) throw new ArithError(`${expr}: exponent less than 0 (error token is "${expr.slice(n.at)}")`);
        return pow(a, b);
      case "<<":
        return wrap(a << (b & SHIFT_MASK));
      case ">>":
        return wrap(a >> (b & SHIFT_MASK));
      case "<":
        return bool(a < b);
      case "<=":
        return bool(a <= b);
      case ">":
        return bool(a > b);
      case ">=":
        return bool(a >= b);
      case "==":
        return bool(a === b);
      case "!=":
        return bool(a !== b);
      case "&":
        return a & b;
      case "|":
        return a | b;
      case "^":
        return a ^ b;
    }
    throw new ArithError(`${expr}: syntax error in expression`);
  };
  const evNode = (n: Node): bigint => {
    switch (n.k) {
      case "num":
        return n.v;
      case "var":
        return value(n.name);
      case "un": {
        const a = ev(n.a);
        if (n.op === "-") return wrap(-a);
        if (n.op === "!") return bool(a === ZERO);
        if (n.op === "~") return wrap(~a);
        return a;
      }
      case "tern":
        return ev(n.c) !== ZERO ? ev(n.a) : ev(n.b);
      case "bin": {
        // Chaîne `a + b + c + …` (arbre penché à gauche) : parcourue sans récursion.
        const spine: Extract<Node, { k: "bin" }>[] = [];
        let cur: Node = n;
        while (cur.k === "bin") {
          spine.push(cur);
          cur = cur.a;
        }
        let acc = ev(cur);
        for (let k = spine.length - 1; k >= 0; k--) {
          const node = spine[k];
          acc = apply(node, acc, () => ev(node.b));
        }
        return acc;
      }
    }
  };
  return ev(tree);
}
