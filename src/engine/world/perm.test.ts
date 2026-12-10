import { describe, expect, it } from "vitest";
import { canExec, canRead, canWrite, modeString, ROOT } from "./perm";

const alice = { uid: 1001, gid: 1001, groups: [1001, 27], user: "alice" };
const node = (mode: number, owner = 0, group = 0, kind: "file" | "dir" = "file") => ({ kind, owner, group, mode });

describe("droits Unix", () => {
  it("propriétaire, puis groupe (principal ou supplémentaire), puis autres", () => {
    expect(canRead(node(0o600, 1001), alice)).toBe(true);
    expect(canRead(node(0o060, 1001), alice)).toBe(false); // le propriétaire n'a pas r : le groupe ne compte pas
    expect(canRead(node(0o640, 0, 27), alice)).toBe(true);
    expect(canWrite(node(0o640, 0, 27), alice)).toBe(false);
    expect(canRead(node(0o604), alice)).toBe(true);
    expect(canExec(node(0o755, 0, 0, "dir"), alice)).toBe(true);
    expect(canExec(node(0o750, 0, 0, "dir"), alice)).toBe(false);
  });

  it("root lit et écrit tout ; il n'exécute qu'un fichier qui a un bit x", () => {
    expect(canRead(node(0o000), ROOT)).toBe(true);
    expect(canWrite(node(0o000), ROOT)).toBe(true);
    expect(canExec(node(0o644), ROOT)).toBe(false);
    expect(canExec(node(0o744), ROOT)).toBe(true);
    expect(canExec(node(0o000, 5, 5, "dir"), ROOT)).toBe(true);
  });

  it("chaîne de ls -l : s/S, t/T", () => {
    expect(modeString("-", 0o644)).toBe("-rw-r--r--");
    expect(modeString("-", 0o4755)).toBe("-rwsr-xr-x");
    expect(modeString("-", 0o4644)).toBe("-rwSr--r--");
    expect(modeString("d", 0o2775)).toBe("drwxrwsr-x");
    expect(modeString("d", 0o2765)).toBe("drwxrwSr-x");
    expect(modeString("d", 0o1777)).toBe("drwxrwxrwt");
    expect(modeString("d", 0o1776)).toBe("drwxrwxrwT");
    expect(modeString("l", 0o777)).toBe("lrwxrwxrwx");
  });
});
