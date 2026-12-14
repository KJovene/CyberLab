import { describe, expect, it } from "vitest";
import { Vfs } from "../world/vfs";
import { globPaths, hasGlob, matchPattern, type PatChar } from "./glob";

/** Motif sans guillemets ; les caractères entre `'…'` sont protégés. */
function pat(text: string): PatChar[] {
  const out: PatChar[] = [];
  let quoted = false;
  for (const c of text) {
    if (c === "'") quoted = !quoted;
    else out.push({ c, q: quoted });
  }
  return out;
}

describe("matchPattern", () => {
  it("* ? et littéraux", () => {
    expect(matchPattern(pat("*.log"), "a.log")).toBe(true);
    expect(matchPattern(pat("*.log"), "a.txt")).toBe(false);
    expect(matchPattern(pat("a?c"), "abc")).toBe(true);
    expect(matchPattern(pat("a?c"), "ac")).toBe(false);
    expect(matchPattern(pat("*a*b*c*"), "xxaxxbxxcxx")).toBe(true);
    expect(matchPattern(pat("a*"), "a")).toBe(true);
  });

  it("[…] : ensembles, intervalles, négation, classes, ] en tête", () => {
    expect(matchPattern(pat("[abc]x"), "bx")).toBe(true);
    expect(matchPattern(pat("[a-c]"), "d")).toBe(false);
    expect(matchPattern(pat("[!a-c]"), "d")).toBe(true);
    expect(matchPattern(pat("[^a-c]"), "b")).toBe(false);
    expect(matchPattern(pat("[[:digit:]][[:alpha:]]"), "1z")).toBe(true);
    expect(matchPattern(pat("[]x]"), "]")).toBe(true);
    expect(matchPattern(pat("[ab"), "[ab")).toBe(true);
  });

  it("caractères protégés : littéraux", () => {
    expect(matchPattern(pat("'*'"), "*")).toBe(true);
    expect(matchPattern(pat("'*'"), "a")).toBe(false);
    expect(hasGlob(pat("'*'.txt"))).toBe(false);
    expect(hasGlob(pat("*.txt"))).toBe(true);
  });

  it("pas d'explosion sur un motif pathologique", () => {
    expect(matchPattern(pat("*a".repeat(30) + "b"), "a".repeat(60))).toBe(false);
  });
});

describe("globPaths", () => {
  const vfs = Vfs.fromRecord({ "/d/a.txt": "", "/d/b.txt": "", "/d/.h.txt": "", "/d/sub/c.txt": "", "/e/sub/c.txt": "" });

  it("relatif, absolu, plusieurs niveaux, tri", () => {
    expect(globPaths(pat("*.txt"), { vfs, cwd: "/d" }, 100)).toEqual(["a.txt", "b.txt"]);
    expect(globPaths(pat("/*/sub/*.txt"), { vfs, cwd: "/" }, 100)).toEqual(["/d/sub/c.txt", "/e/sub/c.txt"]);
    expect(globPaths(pat("../d/s*"), { vfs, cwd: "/e" }, 100)).toEqual(["../d/sub"]);
    expect(globPaths(pat("*/"), { vfs, cwd: "/d" }, 100)).toEqual(["sub/"]);
    expect(globPaths(pat(".*"), { vfs, cwd: "/d" }, 100)).toEqual([".h.txt"]);
    expect(globPaths(pat("*.zip"), { vfs, cwd: "/d" }, 100)).toEqual([]);
  });

  it("au-delà de la borne : null", () => {
    expect(globPaths(pat("/d/*"), { vfs, cwd: "/" }, 2)).toBeNull();
  });
});
