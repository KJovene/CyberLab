import type { Vfs } from "../world/vfs";

/** Caractère d'un motif : `q` (protégé par des guillemets ou `\`) le rend littéral. */
export interface PatChar {
  c: string;
  q: boolean;
}

type Token =
  | { kind: "star" }
  | { kind: "any" }
  | { kind: "char"; c: string }
  | { kind: "set"; negate: boolean; test: (c: string) => boolean };

const CLASSES: Record<string, (c: string) => boolean> = {
  alpha: (c) => /^[A-Za-z]$/.test(c),
  digit: (c) => /^[0-9]$/.test(c),
  alnum: (c) => /^[A-Za-z0-9]$/.test(c),
  upper: (c) => /^[A-Z]$/.test(c),
  lower: (c) => /^[a-z]$/.test(c),
  space: (c) => /^\s$/.test(c),
  blank: (c) => c === " " || c === "\t",
  punct: (c) => /^[!-/:-@[-`{-~]$/.test(c),
  xdigit: (c) => /^[0-9A-Fa-f]$/.test(c),
  print: (c) => c >= " " && c !== "\x7f",
  graph: (c) => c > " " && c !== "\x7f",
  cntrl: (c) => c < " " || c === "\x7f",
};

/** `[…]` qui commence à l'indice `i` : l'élément et l'indice qui suit `]`, ou `null` (crochet littéral). */
function bracket(p: PatChar[], i: number): { token: Token; next: number } | null {
  let k = i + 1;
  let negate = false;
  if (k < p.length && !p[k].q && (p[k].c === "!" || p[k].c === "^")) {
    negate = true;
    k++;
  }
  const tests: ((c: string) => boolean)[] = [];
  let first = true;
  while (k < p.length) {
    const cur = p[k];
    if (!cur.q && cur.c === "]" && !first) {
      const test = (c: string) => tests.some((t) => t(c));
      return { token: { kind: "set", negate, test }, next: k + 1 };
    }
    first = false;
    if (!cur.q && cur.c === "[" && p[k + 1]?.c === ":" && !p[k + 1].q) {
      // Classe [:nom:]
      let j = k + 2;
      let name = "";
      while (j < p.length && p[j].c !== ":") name += p[j++].c;
      if (p[j]?.c === ":" && p[j + 1]?.c === "]" && CLASSES[name]) {
        tests.push(CLASSES[name]);
        k = j + 2;
        continue;
      }
    }
    if (p[k + 1] && !p[k + 1].q && p[k + 1].c === "-" && p[k + 2] && !(p[k + 2].c === "]" && !p[k + 2].q)) {
      const lo = cur.c;
      const hi = p[k + 2].c;
      tests.push((c) => c >= lo && c <= hi);
      k += 3;
      continue;
    }
    const lit = cur.c;
    tests.push((c) => c === lit);
    k++;
  }
  return null;
}

function compile(p: PatChar[]): Token[] {
  const tokens: Token[] = [];
  for (let i = 0; i < p.length; ) {
    const { c, q } = p[i];
    if (!q && c === "*") {
      if (tokens[tokens.length - 1]?.kind !== "star") tokens.push({ kind: "star" });
      i++;
    } else if (!q && c === "?") {
      tokens.push({ kind: "any" });
      i++;
    } else if (!q && c === "[") {
      const b = bracket(p, i);
      if (b) {
        tokens.push(b.token);
        i = b.next;
      } else {
        tokens.push({ kind: "char", c });
        i++;
      }
    } else {
      tokens.push({ kind: "char", c });
      i++;
    }
  }
  return tokens;
}

function one(t: Token, c: string): boolean {
  if (t.kind === "any") return true;
  if (t.kind === "char") return t.c === c;
  if (t.kind === "set") return t.test(c) !== t.negate;
  return false;
}

/** Vrai si le motif contient un `*`, `?` ou `[` non protégé. */
export function hasGlob(p: PatChar[]): boolean {
  return p.some((x) => !x.q && (x.c === "*" || x.c === "?" || x.c === "["));
}

/** Correspondance d'un motif de shell sur tout `s` (retour arrière sur la dernière `*` : temps linéaire par étoile). */
export function matchPattern(p: PatChar[], s: string): boolean {
  const chars = [...s];
  return matchTokens(compile(p), chars, 0, chars.length);
}

/** Motif compilé, pour l'essayer sur plusieurs portions d'un même texte (`${X%motif}`). */
export interface CompiledPattern {
  tokens: Token[];
}

export function compilePattern(p: PatChar[]): CompiledPattern {
  return { tokens: compile(p) };
}

/** Le motif correspond-il exactement à `chars[from..to)` ? */
export function matchAt(p: CompiledPattern, chars: string[], from: number, to: number): boolean {
  return matchTokens(p.tokens, chars, from, to);
}

/**
 * Forme simple d'un motif, traitée en temps linéaire : texte sans joker (`lit`), `*texte` (`star-lit`),
 * `texte*` (`lit-star`) ; sinon `null`.
 */
export function simplePattern(p: PatChar[]): { kind: "lit" | "star-lit" | "lit-star"; text: string } | null {
  const isStar = (x: PatChar | undefined) => x !== undefined && !x.q && x.c === "*";
  const text = (xs: PatChar[]) => (hasGlob(xs) ? null : xs.map((x) => x.c).join(""));
  if (!hasGlob(p)) return { kind: "lit", text: text(p)! };
  if (isStar(p[0])) {
    const rest = text(p.slice(1));
    if (rest !== null) return { kind: "star-lit", text: rest };
  }
  if (isStar(p[p.length - 1])) {
    const rest = text(p.slice(0, -1));
    if (rest !== null) return { kind: "lit-star", text: rest };
  }
  return null;
}

function matchTokens(tokens: Token[], s: string[], from: number, to: number): boolean {
  let ti = 0;
  let si = from;
  let starT = -1;
  let starS = from;
  while (si < to) {
    const t = tokens[ti];
    if (t && t.kind === "star") {
      starT = ti++;
      starS = si;
    } else if (t && one(t, s[si])) {
      ti++;
      si++;
    } else if (starT !== -1) {
      ti = starT + 1;
      si = ++starS;
    } else {
      return false;
    }
  }
  while (tokens[ti]?.kind === "star") ti++;
  return ti === tokens.length;
}

function split(p: PatChar[]): PatChar[][] {
  const segs: PatChar[][] = [[]];
  for (const x of p) {
    if (x.c === "/") segs.push([]);
    else segs[segs.length - 1].push(x);
  }
  return segs;
}

const join = (dir: string, name: string) => (dir === "/" ? `/${name}` : `${dir}/${name}`);

/**
 * Chemins qui correspondent au motif, écrits comme le motif (relatifs s'il l'est), triés dossier par
 * dossier comme bash (`a/x` avant `a-b/x`) ; `[]` si aucun, `null` au-delà de `max` (chemins
 * intermédiaires compris). `*` et `?` ne prennent pas le `.` initial d'un nom, et `.`/`..` ne sont jamais
 * produits (bash 5.2, `globskipdots`). `check` est appelé pour chaque dossier parcouru (budget du rejeu).
 */
export function globPaths(p: PatChar[], fs: { vfs: Vfs; cwd: string }, max: number, check?: () => void): string[] | null {
  const absolute = p[0]?.c === "/";
  const segs = split(absolute ? p.slice(1) : p);
  let bases: { abs: string; shown: string }[] = [{ abs: absolute ? "/" : fs.cwd, shown: absolute ? "/" : "" }];
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    const last = k === segs.length - 1;
    const sep = last ? "" : "/";
    const next: { abs: string; shown: string }[] = [];
    for (const b of bases) {
      check?.();
      if (!hasGlob(seg)) {
        const name = seg.map((x) => x.c).join("");
        const abs = fs.vfs.resolve(b.abs, name === "" ? "." : name, "/");
        const kind = fs.vfs.stat(abs);
        if (kind === "dir" || (last && kind !== null)) next.push({ abs, shown: b.shown + name + sep });
        continue;
      }
      if (fs.vfs.stat(b.abs) !== "dir") continue;
      const tokens = compile(seg);
      const dotOk = seg[0]?.c === ".";
      const names = fs.vfs.list(b.abs).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      for (const name of names) {
        if (name === "." || name === "..") continue;
        if (name.startsWith(".") && !dotOk) continue;
        const chars = [...name];
        if (!matchTokens(tokens, chars, 0, chars.length)) continue;
        const abs = join(b.abs, name);
        if (!last && fs.vfs.stat(abs) !== "dir") continue;
        next.push({ abs, shown: b.shown + name + sep });
      }
      if (next.length > max) return null;
    }
    if (next.length > max) return null;
    bases = next;
  }
  return bases.map((b) => b.shown);
}
