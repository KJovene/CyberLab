import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import { makeSession } from "../testing/fixtures";
import { diffBlocks, MAX_EDIT_DISTANCE, type Block } from "./diff";

/** Générateur déterministe (LCG) pour des cas reproductibles. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x;
  };
}

/** Longueur de la plus longue sous-suite commune (programmation dynamique de référence). */
function lcs(a: Int32Array, b: Int32Array): number {
  let prev = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Int32Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length];
}

/** Applique les blocs à `a` : doit redonner `b`. */
function apply(a: Int32Array, b: Int32Array, blocks: Block[]): number[] {
  const out: number[] = [];
  let i = 0;
  for (const bl of blocks) {
    expect(bl.a0).toBeGreaterThanOrEqual(i);
    // Entre deux blocs, les lignes sont communes et alignées.
    for (; i < bl.a0; i++) out.push(a[i]);
    for (let j = bl.b0; j < bl.b1; j++) out.push(b[j]);
    i = bl.a1;
  }
  for (; i < a.length; i++) out.push(a[i]);
  return out;
}

describe("diffBlocks (Myers borné)", () => {
  it("diff minimal et exact sur 300 cas aléatoires", () => {
    const r = rng(42);
    for (let t = 0; t < 300; t++) {
      const n = r() % 40;
      const m = r() % 40;
      const alphabet = 1 + (r() % 5);
      const a = Int32Array.from({ length: n }, () => r() % alphabet);
      const b = Int32Array.from({ length: m }, () => r() % alphabet);
      const { blocks, simplified } = diffBlocks(a, b);
      expect(simplified).toBe(false);
      expect(apply(a, b, blocks)).toEqual([...b]);
      const edits = blocks.reduce((s, bl) => s + (bl.a1 - bl.a0) + (bl.b1 - bl.b0), 0);
      expect(edits).toBe(n + m - 2 * lcs(a, b));
      for (const bl of blocks) expect(bl.a1 - bl.a0 + (bl.b1 - bl.b0)).toBeGreaterThan(0);
    }
  });

  it("au-delà de la borne : un seul bloc central, exact (début et fin communs gardés)", () => {
    const n = MAX_EDIT_DISTANCE * 2;
    const a = Int32Array.from({ length: n + 2 }, (_, i) => (i === 0 || i === n + 1 ? -1 : i));
    const b = Int32Array.from({ length: n + 2 }, (_, i) => (i === 0 || i === n + 1 ? -1 : n + i));
    const t = performance.now();
    const { blocks, simplified } = diffBlocks(a, b);
    expectQuick(performance.now() - t, 1000);
    expect(simplified).toBe(true);
    expect(blocks).toEqual([{ a0: 1, a1: n + 1, b0: 1, b1: n + 1 }]);
    expect(apply(a, b, blocks)).toEqual([...b]);
  });

  it("gros fichiers peu différents : diff exact et rapide", () => {
    const n = 100_000;
    const a = Int32Array.from({ length: n }, (_, i) => i);
    const b = Int32Array.from(a);
    for (let k = 0; k < 50; k++) b[k * 1997] = -k - 1;
    const t = performance.now();
    const { blocks, simplified } = diffBlocks(a, b);
    expectQuick(performance.now() - t, 1000);
    expect(simplified).toBe(false);
    expect(blocks).toHaveLength(50);
  });
});

describe("diff : formats et cas particuliers", () => {
  it("fin de fichier sans fin de ligne", () => {
    const s = makeSession();
    s.world.attacker.vfs.write("/home/recrue/a", "x\ny");
    s.world.attacker.vfs.write("/home/recrue/b", "x\ny\n");
    expect(s.execute("diff a b").stdout).toBe("2c2\n< y\n\\ No newline at end of file\n---\n> y\n");
  });
  it("-q, -s, -U 0, entrée standard, fichier contre dossier, dossiers non simulés", () => {
    const s = makeSession();
    s.execute("printf '1\\n2\\n3\\n' > a; printf '1\\nX\\n3\\n' > b; mkdir d; cp a d/a");
    expect(s.execute("diff -q a b")).toMatchObject({ stdout: "Files a and b differ\n", exitCode: 1 });
    expect(s.execute("diff -s a d/a")).toMatchObject({ stdout: "Files a and d/a are identical\n", exitCode: 0 });
    expect(s.execute("diff -U0 a b").stdout.split("\n").slice(2).join("\n")).toBe("@@ -2 +2 @@\n-2\n+X\n");
    expect(s.execute("cat b | diff a -").stdout).toBe("2c2\n< 2\n---\n> X\n");
    expect(s.execute("diff a d").exitCode).toBe(0);
    expect(s.execute("diff d d")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("(CyberLab)") });
    expect(s.execute("diff a")).toMatchObject({ stderr: "diff: missing operand after 'a'\ndiff: Try 'diff --help' for more information.", exitCode: 2 });
    expect(s.execute("diff a nope")).toMatchObject({ stderr: "diff: nope: No such file or directory", exitCode: 2 });
    expect(s.execute("diff -y a b").exitCode).toBe(2);
  });
  it("suppression en tête, ajout en fin (format normal) et morceaux séparés (-u)", () => {
    const s = makeSession();
    const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `l${from + i}\n`).join("");
    s.world.attacker.vfs.write("/home/recrue/a", lines(1, 20));
    s.world.attacker.vfs.write("/home/recrue/b", lines(2, 10) + "nouveau\n" + lines(11, 21));
    expect(s.execute("diff a b").stdout).toBe("1d0\n< l1\n10a10\n> nouveau\n20a21\n> l21\n");
    const u = s.execute("diff -u a b").stdout.split("\n").slice(2).join("\n");
    expect(u).toBe(
      ["@@ -1,4 +1,3 @@", "-l1", " l2", " l3", " l4", "@@ -8,6 +7,7 @@", " l8", " l9", " l10", "+nouveau", " l11", " l12", " l13", "@@ -18,3 +18,4 @@", " l18", " l19", " l20", "+l21", ""].join("\n"),
    );
  });
});
