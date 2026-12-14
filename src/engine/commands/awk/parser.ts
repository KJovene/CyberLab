import { AwkSyntaxError, tokenize, type Token } from "./lexer";

/**
 * Analyse syntaxique d'un programme `awk` (grammaire POSIX) en arbre. Bornes : profondeur de l'arbre et
 * imbrication limitées (`MAX_DEPTH`), pour que ni l'analyse ni l'évaluation (récursives) ne puissent
 * épuiser la pile. Les formes non simulées (fonctions définies, `getline`, redirections de `print`)
 * lèvent `AwkUnsupported` avec un message en français.
 */

/** Profondeur maximale de l'arbre (expressions et instructions imbriquées). */
export const MAX_DEPTH = 200;
/**
 * Expressions complètes imbriquées les unes dans les autres (parenthèses, arguments d'une fonction,
 * indices `a[…]`, branches de `?:`, affectations en chaîne) : chaque niveau repasse par toute la chaîne
 * des priorités, coûteuse en pile ; bornée bien en dessous de la plus petite pile réaliste (P7-R23).
 */
export const MAX_EXPR_NESTING = 24;

export type Expr = { d: number } & (
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "re"; src: string }
  | { k: "var"; name: string }
  | { k: "idx"; name: string; subs: Expr[] }
  | { k: "field"; e: Expr }
  | { k: "assign"; op: string; target: LValue; e: Expr }
  | { k: "cond"; c: Expr; a: Expr; b: Expr }
  | { k: "and" | "or"; a: Expr; b: Expr }
  | { k: "in"; subs: Expr[]; name: string }
  | { k: "match"; neg: boolean; a: Expr; re: Expr }
  | { k: "cmp"; op: string; a: Expr; b: Expr }
  | { k: "concat"; a: Expr; b: Expr }
  | { k: "bin"; op: string; a: Expr; b: Expr }
  | { k: "unary"; op: string; e: Expr }
  | { k: "incdec"; op: "++" | "--"; prefix: boolean; target: LValue }
  | { k: "call"; name: string; args: Expr[] }
  | { k: "group"; e: Expr }
);

export type LValue = Extract<Expr, { k: "var" } | { k: "idx" } | { k: "field" }>;

export type Stmt =
  | { k: "print"; args: Expr[] }
  | { k: "printf"; args: Expr[] }
  | { k: "expr"; e: Expr }
  | { k: "if"; c: Expr; t: Stmt; f: Stmt | null }
  | { k: "while"; c: Expr; body: Stmt }
  | { k: "do"; body: Stmt; c: Expr }
  | { k: "for"; init: Expr | null; c: Expr | null; step: Expr | null; body: Stmt }
  | { k: "forin"; v: LValue; arr: string; body: Stmt }
  | { k: "block"; body: Stmt[] }
  | { k: "next" }
  | { k: "exit"; e: Expr | null }
  | { k: "break" }
  | { k: "continue" }
  | { k: "delete"; name: string; subs: Expr[] | null };

export interface Item {
  kind: "begin" | "end" | "main";
  pattern: Expr | null;
  /** Fin d'une plage `motif1, motif2`. */
  pattern2: Expr | null;
  /** `null` : action par défaut (`print`). */
  action: Stmt[] | null;
}

export class AwkUnsupported extends Error {}

const NOT_SIMULATED = (what: string) => `awk: (CyberLab) ${what}`;

type ExprBody = Expr extends infer E ? (E extends { d: number } ? Omit<E, "d"> : never) : never;

/** Fonctions prédéfinies refusées (jamais exécutées). */
export const UNSUPPORTED_BUILTINS: Record<string, string> = {
  system: "system() n'est pas simulé : awk ne lance aucune commande dans CyberLab (lance-la toi-même dans le terminal).",
  close: "close() n'est pas simulé (pas de fichier ni de commande ouverts par awk dans CyberLab).",
  fflush: "fflush() n'est pas simulé.",
};

export class Parser {
  private i = 0;
  private readonly t: Token[];
  /** Imbrication des appels récursifs en cours. */
  private nesting = 0;
  /** Expressions complètes en cours d'analyse (`MAX_EXPR_NESTING`). */
  private exprs = 0;
  /** Dans la liste d'arguments de `print` (hors parenthèses) : `>` y est une redirection. */
  private inPrint = false;
  /** Boucles englobantes (`break`/`continue` n'ont de sens que dedans, comme dans gawk). */
  private loops = 0;

  constructor(src: string) {
    this.t = tokenize(src);
    // Formes non simulées reconnues d'emblée, où qu'elles soient (même au milieu d'une expression).
    for (const t of this.t) {
      if (t.kind !== "kw") continue;
      if (t.value === "function") throw new AwkUnsupported(NOT_SIMULATED("les fonctions définies (function) ne sont pas simulées."));
      if (t.value === "getline") throw new AwkUnsupported(NOT_SIMULATED("getline n'est pas simulé : awk lit déjà chaque ligne de l'entrée."));
      if (t.value === "nextfile") throw new AwkUnsupported(NOT_SIMULATED("nextfile n'est pas simulé."));
    }
  }

  private get tok(): Token {
    return this.t[this.i];
  }

  private is(kind: Token["kind"], value?: string): boolean {
    const t = this.tok;
    return t.kind === kind && (value === undefined || t.value === value);
  }

  private isOp(value: string): boolean {
    return this.is("op", value);
  }

  private fail(at: Token = this.tok): never {
    throw new AwkSyntaxError("syntax error", at.pos);
  }

  private expectOp(value: string): void {
    if (!this.isOp(value)) this.fail();
    this.i++;
  }

  private skipNewlines(): void {
    while (this.is("newline")) this.i++;
  }

  private node(body: ExprBody, ...children: (Expr | null | undefined)[]): Expr {
    let d = 0;
    for (const c of children) if (c && c.d > d) d = c.d;
    if (d + 1 > MAX_DEPTH) throw new AwkUnsupported(NOT_SIMULATED(`programme trop imbriqué (profondeur limitée à ${MAX_DEPTH})`));
    return { ...body, d: d + 1 } as Expr;
  }

  private enter(): void {
    if (++this.nesting > MAX_DEPTH) throw new AwkUnsupported(NOT_SIMULATED(`programme trop imbriqué (profondeur limitée à ${MAX_DEPTH})`));
  }

  private leave(): void {
    this.nesting--;
  }

  // ———————————————————————————————————————— programme

  program(): Item[] {
    const items: Item[] = [];
    for (;;) {
      while (this.is("newline") || this.isOp(";")) this.i++;
      if (this.is("eof")) break;
      items.push(this.item());
    }
    return items;
  }

  private item(): Item {
    if (this.is("kw", "function")) throw new AwkUnsupported(NOT_SIMULATED("les fonctions définies (function) ne sont pas simulées."));
    if (this.is("kw", "BEGIN") || this.is("kw", "END")) {
      const kind = this.tok.value === "BEGIN" ? "begin" : "end";
      this.i++;
      this.skipNewlines();
      if (!this.isOp("{")) this.fail();
      return { kind, pattern: null, pattern2: null, action: this.action() };
    }
    let pattern: Expr | null = null;
    let pattern2: Expr | null = null;
    if (!this.isOp("{")) {
      pattern = this.expr();
      if (this.isOp(",")) {
        this.i++;
        this.skipNewlines();
        pattern2 = this.expr();
      }
    }
    const action = this.isOp("{") ? this.action() : null;
    if (action === null && !(this.is("newline") || this.isOp(";") || this.is("eof"))) this.fail();
    return { kind: "main", pattern, pattern2, action };
  }

  private action(): Stmt[] {
    this.expectOp("{");
    this.enter();
    const body: Stmt[] = [];
    for (;;) {
      while (this.is("newline") || this.isOp(";")) this.i++;
      if (this.isOp("}")) break;
      if (this.is("eof")) this.fail();
      body.push(this.statement());
    }
    this.i++;
    this.leave();
    return body;
  }

  // ———————————————————————————————————————— instructions

  /** Fin d'une instruction simple : `;`, fin de ligne, ou `}` / fin du programme (non consommés). */
  private endSimple(): void {
    if (this.isOp(";") || this.is("newline")) {
      this.i++;
      return;
    }
    if (this.isOp("}") || this.is("eof")) return;
    this.fail();
  }

  /** Instruction après `if (…)`, `while (…)`, `else`… : saute les fins de ligne avant. */
  private body(): Stmt {
    this.skipNewlines();
    if (this.isOp(";")) {
      this.i++;
      return { k: "block", body: [] };
    }
    return this.statement();
  }

  /** Corps d'une boucle : `break` et `continue` y sont permis. */
  private loopBody(): Stmt {
    this.loops++;
    try {
      return this.body();
    } finally {
      this.loops--;
    }
  }

  private statement(): Stmt {
    this.enter();
    try {
      return this.statementInner();
    } finally {
      this.leave();
    }
  }

  private statementInner(): Stmt {
    const t = this.tok;
    if (t.kind === "op" && t.value === "{") return { k: "block", body: this.action() };
    if (t.kind === "kw") {
      switch (t.value) {
        case "if": {
          this.i++;
          this.expectOp("(");
          const c = this.expr();
          this.expectOp(")");
          const then = this.body();
          // `if (c) instr ; else …` : le séparateur avant `else` est permis.
          const save = this.i;
          while (this.is("newline") || this.isOp(";")) this.i++;
          if (this.is("kw", "else")) {
            this.i++;
            return { k: "if", c, t: then, f: this.body() };
          }
          this.i = save;
          return { k: "if", c, t: then, f: null };
        }
        case "while": {
          this.i++;
          this.expectOp("(");
          const c = this.expr();
          this.expectOp(")");
          if (this.isOp(";")) {
            this.i++;
            return { k: "while", c, body: { k: "block", body: [] } };
          }
          return { k: "while", c, body: this.loopBody() };
        }
        case "do": {
          this.i++;
          const body = this.loopBody();
          while (this.is("newline") || this.isOp(";")) this.i++;
          if (!this.is("kw", "while")) this.fail();
          this.i++;
          this.expectOp("(");
          const c = this.expr();
          this.expectOp(")");
          this.endSimple();
          return { k: "do", body, c };
        }
        case "for":
          return this.forStatement();
        case "next":
          this.i++;
          this.endSimple();
          return { k: "next" };
        case "nextfile":
          throw new AwkUnsupported(NOT_SIMULATED("nextfile n'est pas simulé."));
        case "break":
        case "continue":
          if (this.loops === 0) {
            const what = t.value === "break" ? "`break' is not allowed outside a loop or switch" : "`continue' is not allowed outside a loop";
            throw new AwkSyntaxError(`error: ${what}`, t.pos);
          }
          this.i++;
          this.endSimple();
          return { k: t.value };
        case "exit": {
          this.i++;
          const e = this.is("newline") || this.isOp(";") || this.isOp("}") || this.is("eof") ? null : this.expr();
          this.endSimple();
          return { k: "exit", e };
        }
        case "return":
          throw new AwkUnsupported(NOT_SIMULATED("return n'a de sens que dans une fonction définie (non simulées)."));
        case "delete": {
          this.i++;
          if (!this.is("name")) this.fail();
          const name = this.tok.value;
          this.i++;
          let subs: Expr[] | null = null;
          if (this.isOp("[")) subs = this.subscripts();
          this.endSimple();
          return { k: "delete", name, subs };
        }
        case "print":
        case "printf": {
          this.i++;
          const args = this.printArgs();
          if (this.isOp(">") || this.isOp(">>") || this.isOp("|")) {
            throw new AwkUnsupported(NOT_SIMULATED(`la redirection de ${t.value} (> fichier, | commande) n'est pas simulée : redirige la sortie de awk dans le terminal.`));
          }
          if (t.value === "printf" && args.length === 0) this.fail();
          this.endSimple();
          return { k: t.value, args };
        }
        case "getline":
          throw new AwkUnsupported(NOT_SIMULATED("getline n'est pas simulé : awk lit déjà chaque ligne de l'entrée."));
        default:
          this.fail();
      }
    }
    if (t.kind === "op" && t.value === ";") {
      this.i++;
      return { k: "block", body: [] };
    }
    const e = this.expr();
    this.endSimple();
    return { k: "expr", e };
  }

  private forStatement(): Stmt {
    this.i++;
    this.expectOp("(");
    // `for (k in tableau)` (parenthèses autour de k comprises).
    const t = this.t;
    const at = this.i;
    const paren = t[at].kind === "op" && t[at].value === "(";
    const k = paren ? at + 1 : at;
    if (t[k]?.kind === "name" && t[k + 1]?.kind === "kw" && t[k + 1].value === "in" && t[k + 2]?.kind === "name") {
      const after = k + 3;
      if (!paren && t[after]?.kind === "op" && t[after].value === ")") {
        this.i = after + 1;
        const v = { k: "var", name: t[k].value, d: 1 } as LValue;
        return { k: "forin", v, arr: t[k + 2].value, body: this.loopBody() };
      }
    }
    const init = this.isOp(";") ? null : this.expr();
    this.expectOp(";");
    this.skipNewlines();
    const c = this.isOp(";") ? null : this.expr();
    this.expectOp(";");
    this.skipNewlines();
    const step = this.isOp(")") ? null : this.expr();
    this.expectOp(")");
    if (this.isOp(";")) {
      this.i++;
      return { k: "for", init, c, step, body: { k: "block", body: [] } };
    }
    return { k: "for", init, c, step, body: this.loopBody() };
  }

  /** Arguments de `print`/`printf` : liste (entre parenthèses ou non) où `>` est une redirection. */
  private printArgs(): Expr[] {
    if (this.is("newline") || this.isOp(";") || this.isOp("}") || this.is("eof") || this.isOp(">") || this.isOp(">>") || this.isOp("|")) return [];
    if (this.isOp("(")) {
      const save = this.i;
      this.i++;
      const saved = this.inPrint;
      this.inPrint = false;
      try {
        const list = this.exprList(")");
        this.expectOp(")");
        if (this.is("newline") || this.isOp(";") || this.isOp("}") || this.is("eof") || this.isOp(">") || this.isOp(">>") || this.isOp("|")) return list;
      } catch (e) {
        if (!(e instanceof AwkSyntaxError)) throw e;
      } finally {
        this.inPrint = saved;
      }
      this.i = save;
    }
    const saved = this.inPrint;
    this.inPrint = true;
    try {
      return this.exprList(null);
    } finally {
      this.inPrint = saved;
    }
  }

  /** Liste d'expressions séparées par des virgules (fins de ligne permises après une virgule). */
  private exprList(close: string | null): Expr[] {
    const list: Expr[] = [];
    if (close !== null && this.isOp(close)) return list;
    for (;;) {
      list.push(this.expr());
      if (!this.isOp(",")) return list;
      this.i++;
      this.skipNewlines();
    }
  }

  private subscripts(): Expr[] {
    this.expectOp("[");
    const saved = this.inPrint;
    this.inPrint = false;
    const subs = this.exprList("]");
    this.inPrint = saved;
    if (subs.length === 0) this.fail();
    this.expectOp("]");
    return subs;
  }

  // ———————————————————————————————————————— expressions

  expr(): Expr {
    if (this.exprs >= MAX_EXPR_NESTING) {
      throw new AwkUnsupported(NOT_SIMULATED(`expression trop imbriquée (parenthèses, arguments, indices : ${MAX_EXPR_NESTING} niveaux au plus)`));
    }
    this.exprs++;
    this.enter();
    try {
      return this.assignment();
    } finally {
      this.leave();
      this.exprs--;
    }
  }

  private assignment(): Expr {
    const left = this.ternary();
    const t = this.tok;
    if (t.kind === "op" && ["=", "+=", "-=", "*=", "/=", "%=", "^="].includes(t.value)) {
      if (left.k !== "var" && left.k !== "idx" && left.k !== "field") this.fail();
      this.i++;
      this.skipNewlines();
      const e = this.expr();
      return this.node({ k: "assign", op: t.value, target: left, e }, left, e);
    }
    return left;
  }

  private ternary(): Expr {
    const c = this.or();
    if (!this.isOp("?")) return c;
    this.i++;
    this.skipNewlines();
    const a = this.expr();
    this.skipNewlines();
    this.expectOp(":");
    this.skipNewlines();
    const b = this.expr();
    return this.node({ k: "cond", c, a, b }, c, a, b);
  }

  private or(): Expr {
    let left = this.and();
    while (this.isOp("||")) {
      this.i++;
      this.skipNewlines();
      const right = this.and();
      left = this.node({ k: "or", a: left, b: right }, left, right);
    }
    return left;
  }

  private and(): Expr {
    let left = this.inExpr();
    while (this.isOp("&&")) {
      this.i++;
      this.skipNewlines();
      const right = this.inExpr();
      left = this.node({ k: "and", a: left, b: right }, left, right);
    }
    return left;
  }

  private inExpr(): Expr {
    let left = this.matchExpr();
    while (this.is("kw", "in")) {
      this.i++;
      if (!this.is("name")) this.fail();
      const name = this.tok.value;
      this.i++;
      left = this.node({ k: "in", subs: [left], name }, left);
    }
    return left;
  }

  private matchExpr(): Expr {
    let left = this.comparison();
    while (this.isOp("~") || this.isOp("!~")) {
      const neg = this.tok.value === "!~";
      this.i++;
      const re = this.comparison();
      left = this.node({ k: "match", neg, a: left, re }, left, re);
    }
    return left;
  }

  private comparison(): Expr {
    let left = this.concatenation();
    for (;;) {
      const t = this.tok;
      if (t.kind !== "op" || !["<", "<=", "!=", "==", ">", ">="].includes(t.value)) return left;
      if (t.value === ">" && this.inPrint) return left;
      this.i++;
      const right = this.concatenation();
      left = this.node({ k: "cmp", op: t.value, a: left, b: right }, left, right);
    }
  }

  /** Un opérande de concaténation peut commencer ici (pas `+`, `-` ni `!`, ambigus). */
  private startsConcat(): boolean {
    const t = this.tok;
    if (t.kind === "num" || t.kind === "str" || t.kind === "ere" || t.kind === "name" || t.kind === "funcname" || t.kind === "builtin") return true;
    if (t.kind === "kw") return t.value === "getline";
    return t.kind === "op" && (t.value === "$" || t.value === "(" || t.value === "++" || t.value === "--");
  }

  private concatenation(): Expr {
    let left = this.additive();
    while (this.startsConcat()) {
      const right = this.additive();
      left = this.node({ k: "concat", a: left, b: right }, left, right);
    }
    return left;
  }

  private additive(): Expr {
    let left = this.multiplicative();
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.tok.value;
      this.i++;
      const right = this.multiplicative();
      left = this.node({ k: "bin", op, a: left, b: right }, left, right);
    }
    return left;
  }

  private multiplicative(): Expr {
    let left = this.unary();
    while (this.isOp("*") || this.isOp("/") || this.isOp("%")) {
      const op = this.tok.value;
      this.i++;
      const right = this.unary();
      left = this.node({ k: "bin", op, a: left, b: right }, left, right);
    }
    return left;
  }

  private unary(): Expr {
    if (this.isOp("!") || this.isOp("-") || this.isOp("+")) {
      const op = this.tok.value;
      this.i++;
      this.enter();
      try {
        const e = this.unary();
        return this.node({ k: "unary", op, e }, e);
      } finally {
        this.leave();
      }
    }
    return this.power();
  }

  private power(): Expr {
    const base = this.postfix();
    if (!this.isOp("^")) return base;
    this.i++;
    this.enter();
    try {
      // Associatif à droite ; l'exposant peut être signé (`2^-1`).
      const exp = this.isOp("-") || this.isOp("+") || this.isOp("!") ? this.unary() : this.power();
      return this.node({ k: "bin", op: "^", a: base, b: exp }, base, exp);
    } finally {
      this.leave();
    }
  }

  private postfix(): Expr {
    const e = this.primary();
    if ((this.isOp("++") || this.isOp("--")) && (e.k === "var" || e.k === "idx" || e.k === "field")) {
      const op = this.tok.value as "++" | "--";
      this.i++;
      return this.node({ k: "incdec", op, prefix: false, target: e }, e);
    }
    return e;
  }

  private primary(): Expr {
    const t = this.tok;
    switch (t.kind) {
      case "num":
        this.i++;
        return this.node({ k: "num", v: t.num! });
      case "str":
        this.i++;
        return this.node({ k: "str", v: t.value });
      case "ere":
        this.i++;
        return this.node({ k: "re", src: t.value });
      case "name": {
        this.i++;
        if (this.isOp("[")) {
          const subs = this.subscripts();
          return this.node({ k: "idx", name: t.value, subs }, ...subs);
        }
        return this.node({ k: "var", name: t.value });
      }
      case "funcname":
        throw new AwkSyntaxError(`fatal: function \`${t.value}' not defined`, t.pos);
      case "builtin":
        return this.builtin();
      case "kw":
        this.fail();
      case "op":
        if (t.value === "$") {
          this.i++;
          this.enter();
          try {
            const e = this.fieldOperand();
            return this.node({ k: "field", e }, e);
          } finally {
            this.leave();
          }
        }
        if (t.value === "++" || t.value === "--") {
          this.i++;
          this.enter();
          try {
            const target = this.primary();
            if (target.k !== "var" && target.k !== "idx" && target.k !== "field") this.fail();
            return this.node({ k: "incdec", op: t.value, prefix: true, target }, target);
          } finally {
            this.leave();
          }
        }
        if (t.value === "-" || t.value === "+" || t.value === "!") return this.unary();
        if (t.value === "(") {
          this.i++;
          const saved = this.inPrint;
          this.inPrint = false;
          try {
            const list = this.exprList(")");
            this.expectOp(")");
            if (list.length === 0) this.fail(t);
            if (list.length > 1) {
              if (!this.is("kw", "in")) this.fail();
              this.i++;
              if (!this.is("name")) this.fail();
              const name = this.tok.value;
              this.i++;
              return this.node({ k: "in", subs: list, name }, ...list);
            }
            return this.node({ k: "group", e: list[0] }, list[0]);
          } finally {
            this.inPrint = saved;
          }
        }
        break;
    }
    this.fail();
  }

  /** Opérande de `$` : `$NF`, `$1`, `$(i+1)`, `$i++` (= `($i)++`), `$-1`, `$++i`. */
  private fieldOperand(): Expr {
    if (this.isOp("-") || this.isOp("+") || this.isOp("!")) {
      const op = this.tok.value;
      this.i++;
      this.enter();
      try {
        const e = this.fieldOperand();
        return this.node({ k: "unary", op, e }, e);
      } finally {
        this.leave();
      }
    }
    return this.primary();
  }

  private builtin(): Expr {
    const t = this.tok;
    const name = t.value;
    this.i++;
    if (UNSUPPORTED_BUILTINS[name] !== undefined) throw new AwkUnsupported(NOT_SIMULATED(UNSUPPORTED_BUILTINS[name]));
    if (!SUPPORTED_BUILTINS.has(name)) throw new AwkUnsupported(NOT_SIMULATED(`la fonction ${name}() n'est pas simulée.`));
    if (!this.isOp("(")) {
      // `length` sans parenthèses : longueur de $0.
      if (name === "length") return this.node({ k: "call", name, args: [] });
      this.fail();
    }
    this.i++;
    const saved = this.inPrint;
    this.inPrint = false;
    let args: Expr[];
    try {
      this.skipNewlines();
      args = this.exprList(")");
      this.skipNewlines();
      this.expectOp(")");
    } finally {
      this.inPrint = saved;
    }
    const arity: Record<string, [number, number]> = {
      length: [0, 1],
      substr: [2, 3],
      index: [2, 2],
      split: [2, 3],
      tolower: [1, 1],
      toupper: [1, 1],
      sprintf: [1, Infinity],
      sub: [2, 3],
      gsub: [2, 3],
      match: [2, 2],
      int: [1, 1],
      sqrt: [1, 1],
      exp: [1, 1],
      log: [1, 1],
      sin: [1, 1],
      cos: [1, 1],
      atan2: [2, 2],
    };
    const [min, max] = arity[name];
    if (args.length < min || args.length > max) throw new AwkSyntaxError(`${name}: called with ${args.length} arguments`, t.pos);
    if (name === "split" && args[1].k !== "var") this.fail(t);
    if ((name === "sub" || name === "gsub") && args[2] && args[2].k !== "var" && args[2].k !== "idx" && args[2].k !== "field") {
      throw new AwkSyntaxError(`${name} third parameter is not a changeable object`, t.pos);
    }
    return this.node({ k: "call", name, args }, ...args);
  }
}

export const SUPPORTED_BUILTINS = new Set(["length", "substr", "index", "split", "tolower", "toupper", "sprintf", "sub", "gsub", "match", "int", "sqrt", "exp", "log", "sin", "cos", "atan2"]);

/** Analyse un programme ; lève `AwkSyntaxError` (position) ou `AwkUnsupported` (message complet). */
export function parseProgram(src: string): Item[] {
  return new Parser(src).program();
}
