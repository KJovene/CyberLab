import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";

describe("ls", () => {
  it("liste le home", () => {
    expect(makeSession().execute("ls").stdout).toBe("mission.txt\nnotes\n");
  });
  it("-la", () => {
    const out = makeSession().execute("ls -la").stdout;
    expect(out).toContain("drwxr-xr-x");
    expect(out).toContain("-rw-r--r--");
    expect(out).toContain("drwxr-xr-x 2 recrue recrue 4096 Dec  8 13:32 notes");
    expect(out.split("\n")[0]).toMatch(/^total \d+$/);
    expect(out.split("\n")[1]).toMatch(/ \.$/);
  });
  it("-l : ligne total et tailles en octets UTF-8", () => {
    const s = makeSession();
    s.execute("cat mission.txt > accent.txt");
    s.execute("echo é > e.txt");
    const out = s.execute("ls -l").stdout.split("\n");
    expect(out[0]).toBe("total 16");
    expect(out.find((l) => l.endsWith(" e.txt"))).toContain(" recrue    3 Dec  8 13:32 e.txt");
    expect(s.execute("ls -l mission.txt").stdout.startsWith("total")).toBe(false);
    expect(s.execute("ls").stdout.startsWith("total")).toBe(false);
  });
  it("chemin inexistant", () => {
    expect(makeSession().execute("ls /nope")).toMatchObject({
      stderr: "ls: cannot access '/nope': No such file or directory",
      exitCode: 2,
    });
  });
  it("option non simulée", () => {
    expect(makeSession().execute("ls -x")).toMatchObject({
      stderr: "ls: option '-x' non simulée dans CyberLab. Tape « man ls » pour les options disponibles.",
      exitCode: 2,
    });
  });
});

describe("cd / pwd", () => {
  it("erreurs", () => {
    const s = makeSession();
    expect(s.execute("cd nope")).toMatchObject({ stderr: "bash: cd: nope: No such file or directory", exitCode: 1 });
    expect(s.execute("cd mission.txt").stderr).toBe("bash: cd: mission.txt: Not a directory");
  });
  it("cd avec plusieurs arguments", () => {
    const s = makeSession();
    expect(s.execute("cd a b")).toMatchObject({ stderr: "bash: cd: too many arguments", exitCode: 1 });
    expect(s.cwd).toBe("/home/recrue");
  });
  it("sans argument et ..", () => {
    const s = makeSession();
    s.execute("cd /etc");
    s.execute("cd");
    expect(s.cwd).toBe("/home/recrue");
    s.execute("cd /");
    s.execute("cd ..");
    expect(s.cwd).toBe("/");
  });
  it("pwd", () => {
    expect(makeSession().execute("pwd").stdout).toBe("/home/recrue\n");
  });
});

describe("cat", () => {
  it("répertoire et absent", () => {
    const s = makeSession();
    expect(s.execute("cat notes")).toMatchObject({ stderr: "cat: notes: Is a directory", exitCode: 1 });
    expect(s.execute("cat absent").stderr).toBe("cat: absent: No such file or directory");
  });
  it("concatène", () => {
    expect(makeSession().execute("cat mission.txt notes/todo.txt").stdout).toBe("Bienvenuescanner\nvisiter\n");
  });
});
