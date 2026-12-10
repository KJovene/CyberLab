import { VfsError, vfsMessage } from "../world/vfs";
import { baseName, joinShown, lines, tools } from "./fileutil";
import { parseOptions, q } from "./fs";
import { checkBudget } from "./limits";
import { chargeText, outputFull, readFile, splitLines, textWorkNotice } from "./textio";
import type { Command, CommandResult } from "./types";

/**
 * `diff` de GNU diffutils : format normal (`3c3`, `< `, `---`, `> `), unifié (`-u`, `-U N`), `-q`, `-s`.
 * Algorithme de Myers borné : au plus `MAX_EDIT_DISTANCE` lignes de différence et `MAX_DIFF_STEPS` pas
 * de comparaison (après retrait du début et de la fin communs). Au-delà, la partie centrale est
 * présentée comme un seul bloc remplacé, avec une note « (CyberLab) » : le résultat reste un diff exact
 * (l'appliquer redonne le second fichier), seulement pas minimal — comme l'heuristique de GNU diff sur
 * les très gros fichiers, qui renonce aussi à la plus courte suite de modifications.
 */

/** Distance d'édition (lignes ajoutées + retirées) au-delà de laquelle Myers renonce. */
export const MAX_EDIT_DISTANCE = 1000;
/** Pas de comparaison de lignes au plus pour un appel (≈ 100 ms au pire). */
export const MAX_DIFF_STEPS = 20_000_000;
export const SIMPLIFIED_NOTE = "diff: (CyberLab) trop de différences : elles sont montrées en un seul bloc (diff exact, mais pas le plus court).";

/** Bloc de différence : `a[a0..a1)` remplacé par `b[b0..b1)` (indices 0-based, fin exclue). */
export interface Block {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

/** Blocs de différence de deux suites d'identifiants de lignes ; `simplified` : Myers a renoncé. */
export function diffBlocks(a: Int32Array, b: Int32Array, check: () => void = () => {}): { blocks: Block[]; simplified: boolean } {
  const n = a.length;
  const m = b.length;
  let pre = 0;
  while (pre < n && pre < m && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
  const A = a.subarray(pre, n - suf);
  const B = b.subarray(pre, m - suf);
  const N = A.length;
  const M = B.length;
  if (N === 0 && M === 0) return { blocks: [], simplified: false };
  const whole = { blocks: [{ a0: pre, a1: n - suf, b0: pre, b1: m - suf }], simplified: false };
  if (N === 0 || M === 0) return whole;

  // Myers : V[k] = x le plus avancé sur la diagonale k ; une copie de V (diagonales -d-1..d+1) par tour.
  const maxD = Math.min(N + M, MAX_EDIT_DISTANCE);
  const off = maxD + 1;
  const v = new Int32Array(2 * maxD + 3);
  v[off + 1] = 0;
  const trace: Int32Array[] = [];
  let steps = 0;
  let found = -1;
  for (let d = 0; d <= maxD && found === -1; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      const x0 = x;
      while (x < N && y < M && A[x] === B[y]) {
        x++;
        y++;
      }
      steps += x - x0 + 1;
      v[off + k] = x;
      if (x >= N && y >= M) {
        found = d;
        break;
      }
    }
    if (steps > MAX_DIFF_STEPS) break;
    if (d % 32 === 0) check();
  }
  if (found === -1) return { ...whole, simplified: true };

  // Retour en arrière : chaque tour d ajoute une ligne retirée (x+1) ou ajoutée (y+1), puis une diagonale.
  /** Ligne retirée (`del`) ou ajoutée, au point (x, y) d'où part le pas. */
  type Op = { del: boolean; x: number; y: number };
  const ops: Op[] = [];
  let x = N;
  let y = M;
  for (let d = found; d > 0; d--) {
    const snap = trace[d];
    const at = (k: number) => snap[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
    }
    ops.push({ del: x !== prevX, x: prevX, y: prevY });
    x = prevX;
    y = prevY;
  }
  ops.reverse();
  // Regroupement en blocs : retraits et ajouts qui se suivent sans ligne commune entre eux.
  const blocks: Block[] = [];
  let cur: Block | null = null;
  for (const op of ops) {
    if (!cur || op.x !== cur.a1 || op.y !== cur.b1) {
      cur = { a0: op.x, a1: op.x, b0: op.y, b1: op.y };
      blocks.push(cur);
    }
    if (op.del) cur.a1++;
    else cur.b1++;
  }
  return { blocks: blocks.map((bl) => ({ a0: bl.a0 + pre, a1: bl.a1 + pre, b0: bl.b0 + pre, b1: bl.b1 + pre })), simplified: false };
}

const NO_EOL = "\\ No newline at end of file";

interface Side {
  name: string;
  lines: string[];
  /** La dernière ligne n'a pas de fin de ligne. */
  noEol: boolean;
  mtime: Date;
}

/** Ligne affichée, suivie de la note de GNU si c'est la dernière d'un fichier sans fin de ligne. */
const show = (prefix: string, s: Side, i: number) => `${prefix}${s.lines[i]}\n${s.noEol && i === s.lines.length - 1 ? NO_EOL + "\n" : ""}`;

function normalFormat(a: Side, b: Side, blocks: Block[]): string {
  const range = (lo: number, hi: number) => (hi - lo <= 1 ? `${hi === lo ? lo : lo + 1}` : `${lo + 1},${hi}`);
  let out = "";
  for (const bl of blocks) {
    if (bl.a0 === bl.a1) out += `${bl.a0}a${range(bl.b0, bl.b1)}\n`;
    else if (bl.b0 === bl.b1) out += `${range(bl.a0, bl.a1)}d${bl.b0}\n`;
    else out += `${range(bl.a0, bl.a1)}c${range(bl.b0, bl.b1)}\n`;
    for (let i = bl.a0; i < bl.a1; i++) out += show("< ", a, i);
    if (bl.a0 !== bl.a1 && bl.b0 !== bl.b1) out += "---\n";
    for (let i = bl.b0; i < bl.b1; i++) out += show("> ", b, i);
    if (outputFull(out)) break;
  }
  return out;
}

/** Date d'en-tête de `diff -u` : `2026-12-10 12:00:00.000000000 +0000`. */
function stamp(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${p(d.getUTCMilliseconds(), 3)}000000 +0000`;
}

function unifiedFormat(a: Side, b: Side, blocks: Block[], context: number): string {
  let out = `--- ${a.name}\t${stamp(a.mtime)}\n+++ ${b.name}\t${stamp(b.mtime)}\n`;
  const range = (start: number, len: number) => (len === 1 ? `${start + 1}` : len === 0 ? `${start},0` : `${start + 1},${len}`);
  let i = 0;
  while (i < blocks.length) {
    // Blocs dont les contextes se touchent : un seul morceau (`@@ … @@`).
    let j = i;
    while (j + 1 < blocks.length && blocks[j + 1].a0 - blocks[j].a1 <= 2 * context) j++;
    const first = blocks[i];
    const last = blocks[j];
    const aStart = Math.max(0, first.a0 - context);
    const aEnd = Math.min(a.lines.length, last.a1 + context);
    const bStart = first.b0 - (first.a0 - aStart);
    const bEnd = last.b1 + (aEnd - last.a1);
    out += `@@ -${range(aStart, aEnd - aStart)} +${range(bStart, bEnd - bStart)} @@\n`;
    let ai = aStart;
    for (let k = i; k <= j; k++) {
      const bl = blocks[k];
      for (; ai < bl.a0; ai++) out += show(" ", a, ai);
      for (let x = bl.a0; x < bl.a1; x++) out += show("-", a, x);
      for (let y = bl.b0; y < bl.b1; y++) out += show("+", b, y);
      ai = bl.a1;
    }
    for (; ai < aEnd; ai++) out += show(" ", a, ai);
    if (outputFull(out)) break;
    i = j + 1;
  }
  return out;
}

const diff: Command = {
  name: "diff",
  summary: "Compare deux fichiers ligne à ligne.",
  manual: lines([
    "diff [-u] [-q] fichier1 fichier2",
    "",
    "À quoi ça sert : voir ce qui a changé entre deux versions d'un fichier.",
    "",
    "Format normal : « 3c3 » (ligne 3 changée), « 5d4 » (supprimée), « 7a8 » (ajoutée) ;",
    "« < » montre la ligne du premier fichier, « > » celle du second.",
    "",
    "Options :",
    "  -u      format unifié : « - » ligne retirée, « + » ligne ajoutée, avec 3 lignes de contexte",
    "          Exemple : diff -u config.bak config",
    "  -U N    format unifié avec N lignes de contexte",
    "  -q      dit seulement si les fichiers diffèrent ; -s : dit aussi s'ils sont identiques",
    "",
    "Code de retour : 0 identiques, 1 différents, 2 problème (fichier illisible…).",
    "Non simulés : la comparaison de dossiers, -r, -i, -w, -c, -y.",
  ]),
  run(ctx) {
    const o = parseOptions("diff", ctx.argv.slice(1), {
      flags: "uqs",
      valued: "U",
      long: { "--unified": "u", "--unified=": "U", "--brief": "q", "--report-identical-files": "s" },
    });
    if ("exitCode" in o) return { ...o, exitCode: 2 };
    const fail = (stderr: string): CommandResult => ({ stdout: "", stderr, exitCode: 2 });
    if (o.operands.length < 2) {
      const after = o.operands.length === 0 ? "diff" : o.operands[0];
      return fail(`diff: missing operand after ${q(after)}\ndiff: Try 'diff --help' for more information.`);
    }
    if (o.operands.length > 2) return fail(`diff: extra operand ${q(o.operands[2])}\ndiff: Try 'diff --help' for more information.`);
    let context = 3;
    const uv = o.values.get("U");
    if (uv !== undefined) {
      if (!/^\d+$/.test(uv)) return fail(`diff: invalid context length ${q(uv)}\ndiff: Try 'diff --help' for more information.`);
      context = Math.min(Number(uv), 1_000_000);
    }
    const unified = o.flags.has("u") || uv !== undefined;
    const { vfs, cred, abs } = tools(ctx);
    let [n1, n2] = o.operands;
    const isDir = (n: string) => n !== "-" && vfs.stat(abs(n), cred)?.kind === "dir";
    if (isDir(n1) && isDir(n2)) return fail("diff: (CyberLab) la comparaison de dossiers n'est pas simulée : compare les fichiers un par un.");
    // `diff f dossier` compare f avec dossier/f (GNU).
    if (isDir(n1)) n1 = joinShown(n1, baseName(n2));
    else if (isDir(n2)) n2 = joinShown(n2, baseName(n1));
    const sides: Side[] = [];
    let stdinUsed = false;
    for (const name of [n1, n2]) {
      checkBudget(ctx);
      let content: string;
      let mtime = ctx.world.clock();
      if (name === "-") {
        content = stdinUsed ? "" : ctx.stdin;
        stdinUsed = true;
      } else {
        try {
          const r = readFile(ctx, name);
          content = r.content;
          mtime = vfs.stat(r.abs, cred)?.mtime ?? mtime;
        } catch (e) {
          if (!(e instanceof VfsError)) throw e;
          return fail(`diff: ${name}: ${vfsMessage(e.code)}`);
        }
      }
      if (!chargeText(ctx, content.length)) return fail(textWorkNotice("diff"));
      sides.push({ name, lines: splitLines(content), noEol: content !== "" && !content.endsWith("\n"), mtime });
    }
    const [a, b] = sides;
    const textA = a.lines.join("\n") + (a.noEol ? "" : "\n");
    const textB = b.lines.join("\n") + (b.noEol ? "" : "\n");
    const same = a.lines.length === b.lines.length && a.noEol === b.noEol && a.lines.every((l, i) => l === b.lines[i]);
    if (same) return { stdout: o.flags.has("s") ? `Files ${a.name} and ${b.name} are identical\n` : "", exitCode: 0 };
    if (o.flags.has("q")) return { stdout: `Files ${a.name} and ${b.name} differ\n`, exitCode: 1 };
    if (textA.includes("\0") || textB.includes("\0")) return { stdout: `Binary files ${a.name} and ${b.name} differ\n`, exitCode: 1 };
    // Identifiants de lignes ; une dernière ligne sans fin de ligne diffère de la même avec fin de ligne.
    const ids = new Map<string, number>();
    const toIds = (s: Side) =>
      Int32Array.from(s.lines, (l, i) => {
        const key = s.noEol && i === s.lines.length - 1 ? `${l}\n` : l;
        let id = ids.get(key);
        if (id === undefined) ids.set(key, (id = ids.size));
        return id;
      });
    const { blocks, simplified } = diffBlocks(toIds(a), toIds(b), () => checkBudget(ctx));
    const stdout = unified ? unifiedFormat(a, b, blocks, context) : normalFormat(a, b, blocks);
    return { stdout, stderr: simplified ? SIMPLIFIED_NOTE : "", exitCode: 1 };
  },
};

export const diffCommands: Command[] = [diff];
