import { describe, expect, it } from "vitest";
import { vi } from "vitest";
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

  it("une commande qui lève une exception ne casse pas la session", () => {
    const s = makeSession();
    s.registry.register({
      name: "boom",
      summary: "",
      manual: "",
      run() {
        throw new RangeError("trop gros");
      },
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = s.execute("boom | cat");
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
    expect(r.stderr).toBe("boom: erreur interne du simulateur (CyberLab)");
    expect(r.exitCode).toBe(0); // code du dernier maillon (cat)
    expect(s.execute("boom").exitCode).toBe(1);
    expect(s.execute("pwd").stdout).toBe("/home/recrue\n");
  });

  it("opérateurs non simulés : message sur stderr, code 2", () => {
    const s = makeSession();
    for (const line of ["cd /tmp && ls", "ls; pwd", "echo $HOME", "cat < mission.txt", "echo hi 2>/dev/null"]) {
      expect(s.execute(line)).toMatchObject({ stdout: "", exitCode: 2 });
      expect(s.execute(line).stderr).toContain("(CyberLab)");
    }
    expect(s.cwd).toBe("/home/recrue");
    expect(s.execute('echo "a;b"').stdout).toBe("a;b\n");
    expect(s.execute("echo '$HOME'").stdout).toBe("$HOME\n");
  });
});
