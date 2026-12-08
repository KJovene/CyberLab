import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";

describe("ShellSession", () => {
  it("prompt", () => {
    const s = makeSession();
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    s.execute("cd /etc");
    expect(s.prompt()).toBe("recrue@kali:/etc$ ");
  });

  it("commande inconnue", () => {
    const r = makeSession().execute("foo");
    expect(r.stderr).toBe("bash: foo: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles.");
    expect(r.exitCode).toBe(127);
  });

  it("ligne vide", () => {
    const s = makeSession();
    expect(s.execute("")).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false });
    expect(s.history).toEqual([]);
  });

  it("erreur de parseur", () => {
    const r = makeSession().execute('echo "abc');
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain("unexpected EOF");
  });

  it("redirection puis lecture", () => {
    const s = makeSession();
    expect(s.execute("cat notes/todo.txt > copie.txt").stdout).toBe("");
    expect(s.execute("cat copie.txt").stdout).toBe("scanner\nvisiter\n");
  });

  it("redirection >> ajoute, > seul tronque, erreurs de cible", () => {
    const s = makeSession();
    s.execute("cat mission.txt > a.txt");
    s.execute("cat mission.txt >> a.txt");
    expect(s.execute("cat a.txt").stdout).toBe("BienvenueBienvenue");
    s.execute("> a.txt");
    expect(s.execute("cat a.txt").stdout).toBe("");
    expect(s.execute("cat mission.txt > nope/x")).toMatchObject({ stderr: "bash: nope/x: No such file or directory", exitCode: 1 });
    expect(s.execute("cat mission.txt > notes")).toMatchObject({ stderr: "bash: notes: Is a directory", exitCode: 1 });
  });

  it("pipeline: stdout devient stdin, code du dernier", () => {
    const s = makeSession();
    expect(s.execute("cat notes/todo.txt | cat").stdout).toBe("scanner\nvisiter\n");
    expect(s.execute("cat absent | cat")).toMatchObject({ stderr: "cat: absent: No such file or directory", exitCode: 0 });
  });

  it("émet file_read et command_run", () => {
    const s = makeSession();
    s.execute("cat ~/mission.txt");
    expect(s.events.some((e) => e.type === "file_read" && e.host === "10.10.0.2" && e.path === "/home/recrue/mission.txt")).toBe(true);
    expect(s.events.some((e) => e.type === "command_run" && e.name === "cat")).toBe(true);
  });
});
