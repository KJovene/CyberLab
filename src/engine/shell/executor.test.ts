import { describe, expect, it } from "vitest";
import { makeSession, makeSshWorld, TEST_PRIVATE_KEY } from "../testing/fixtures";
import { sshPublicKey } from "../services/ssh";
import { parseScript } from "./parser";

const out = (s: ReturnType<typeof makeSession>, line: string) => s.execute(line).stdout;

describe("exécuteur : listes", () => {
  it("&& et || selon le code de sortie, ; toujours", () => {
    const s = makeSession();
    expect(out(s, "false && echo non; echo oui")).toBe("oui\n");
    expect(out(s, "false || echo secours")).toBe("secours\n");
    expect(out(s, "true && echo a || echo b")).toBe("a\n");
    expect(out(s, "false && echo a || echo b")).toBe("b\n");
    expect(out(s, "true || echo a && echo b")).toBe("b\n");
    expect(out(s, "cd /etc; pwd; cd; pwd")).toBe("/etc\n/home/recrue\n");
  });

  it("code de sortie de la ligne = celui de la dernière commande exécutée", () => {
    const s = makeSession();
    expect(s.execute("true; false").exitCode).toBe(1);
    expect(s.execute("false; true").exitCode).toBe(0);
    expect(s.execute("false && true").exitCode).toBe(1);
    expect(s.execute("true || false").exitCode).toBe(0);
    expect(s.execute("cat absent || true").exitCode).toBe(0);
    expect(s.execute("cat absent; echo x")).toEqual({
      stdout: "x\n",
      stderr: "cat: absent: No such file or directory",
      exitCode: 0,
      clear: false,
    });
  });

  it("n'émet command_run que pour les commandes exécutées", () => {
    const s = makeSession();
    s.execute("false && whoami; pwd");
    const names = s.events.all().flatMap((e) => (e.type === "command_run" ? [e.name] : []));
    expect(names).toEqual(["false", "pwd"]);
  });
});

describe("exécuteur : redirections", () => {
  it("/dev/null : écriture perdue, lecture vide", () => {
    const s = makeSession();
    expect(out(s, "echo a > /dev/null; echo b")).toBe("b\n");
    expect(s.execute("cat absent 2>/dev/null")).toEqual({ stdout: "", stderr: "", exitCode: 1, clear: false });
    expect(s.execute("cat < /dev/null")).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false });
    expect(s.currentHost.vfs.stat("/dev/null")).toBeNull();
  });

  it("2>&1 envoie les erreurs dans le tube", () => {
    const s = makeSession();
    expect(out(s, "ls inexistant 2>&1 | grep -c cannot")).toBe("1\n");
    expect(s.execute("ls inexistant | grep -c cannot")).toMatchObject({ stdout: "0\n", exitCode: 1 });
  });

  it(">> ajoute, > tronque, < lit un fichier", () => {
    const s = makeSession();
    expect(out(s, "echo x >> f; echo y >> f; cat f")).toBe("x\ny\n");
    expect(out(s, "cat < f")).toBe("x\ny\n");
    expect(out(s, "echo z > f; cat f")).toBe("z\n");
    expect(s.events.some((e) => e.type === "file_read" && e.path === "/home/recrue/f")).toBe(true);
  });

  it("l'ordre des redirections compte, comme dans bash", () => {
    const s = makeSession();
    expect(s.execute("ls absent > f 2>&1")).toMatchObject({ stdout: "", stderr: "" });
    expect(out(s, "cat f")).toBe("ls: cannot access 'absent': No such file or directory\n");
    expect(s.execute("ls absent 2>&1 > f")).toMatchObject({ stdout: "ls: cannot access 'absent': No such file or directory\n", stderr: "" });
    expect(out(s, "cat f")).toBe("");
    expect(s.execute("cat mission.txt absent &> g")).toMatchObject({ stdout: "", stderr: "" });
    expect(out(s, "cat g")).toBe("Bienvenuecat: absent: No such file or directory\n");
    expect(s.execute("echo erreur >&2")).toEqual({ stdout: "", stderr: "erreur", exitCode: 0, clear: false });
    expect(s.execute("cat absent 2>> g; cat g").stdout).toBe("Bienvenuecat: absent: No such file or directory\ncat: absent: No such file or directory\n");
  });

  it("une redirection impossible empêche la commande, code 1", () => {
    const s = makeSession();
    expect(s.execute("cat < absent")).toEqual({ stdout: "", stderr: "bash: absent: No such file or directory", exitCode: 1, clear: false });
    expect(s.execute("echo a > nope/x; echo suite")).toMatchObject({ stdout: "suite\n", stderr: "bash: nope/x: No such file or directory" });
    expect(s.execute("echo a > mission.txt/x")).toMatchObject({ stderr: "bash: mission.txt/x: Not a directory", exitCode: 1 });
    expect(s.execute("whoami > notes")).toMatchObject({ stderr: "bash: notes: Is a directory", exitCode: 1 });
    expect(s.events.all().some((e) => e.type === "command_run" && e.name === "whoami")).toBe(false);
    expect(s.execute("echo a 2>&x")).toMatchObject({ stderr: "bash: x: ambiguous redirect", exitCode: 1 });
  });

  it(">&fichier redirige les deux sorties (comme &>)", () => {
    const s = makeSession();
    s.execute("cat mission.txt absent >& h");
    expect(out(s, "cat h")).toBe("Bienvenuecat: absent: No such file or directory\n");
  });

  it("redirection dans un tube : la commande suivante ne reçoit rien", () => {
    const s = makeSession();
    expect(s.execute("echo a > f | cat")).toMatchObject({ stdout: "", exitCode: 0 });
    expect(out(s, "cat f")).toBe("a\n");
  });
});

describe("exécuteur : développements pas encore simulés", () => {
  it("$ et affectations refusés pour toute la ligne, sans rien exécuter", () => {
    const s = makeSession();
    const msg = "(CyberLab) les variables et substitutions « $ » ne sont pas simulées.";
    for (const line of ["echo $HOME", 'echo "$(id)"', "echo `id`", "echo a; echo ${X}", "A=1", "A=1 ls", "echo a > $F"]) {
      expect(s.execute(line)).toEqual({ stdout: "", stderr: msg, exitCode: 2, clear: false });
    }
    expect(out(s, "echo '$HOME' \\$x \"a$\" $")).toBe("$HOME $x a$ $\n");
  });
});

describe("exécuteur : commandes interactives", () => {
  const world = () => makeSshWorld(sshPublicKey(TEST_PRIVATE_KEY)!);

  it("ssh dans une ligne composée : refusé, aucun mode ouvert", () => {
    for (const line of ["echo a; ssh admin@10.10.0.10", "ssh admin@10.10.0.10 && ls", "ssh admin@10.10.0.10 > f", "true | ssh admin@10.10.0.10"]) {
      const s = makeSession(world());
      const r = s.execute(line);
      expect(r.stderr).toContain("(CyberLab) tape « ssh » seule sur sa ligne");
      expect(s.inMode()).toBe(false);
    }
    const s = makeSession(world());
    expect(s.execute("ftp 10.10.0.10; ls").stderr).toContain("(CyberLab) tape « ftp » seule sur sa ligne");
  });

  it("ssh seul sur sa ligne ouvre toujours son mode", () => {
    const s = makeSession(world());
    s.execute("ssh admin@10.10.0.10");
    expect(s.inMode()).toBe(true);
  });

  it("exit dans une liste ferme la session distante et arrête la ligne ; dans un tube, rien", () => {
    const s = makeSession(world());
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    s.execute("S3cret!");
    expect(s.remote).toBe(true);
    expect(s.execute("exit | cat").stdout).toBe("");
    expect(s.remote).toBe(true);
    expect(s.execute("echo bye; exit; echo jamais")).toMatchObject({ stdout: "bye\nlogout\nConnection to 10.10.0.10 closed.\n" });
    expect(s.remote).toBe(false);
  });
});

describe("runScript", () => {
  it("exécute un AST avec une entrée standard donnée (à la première commande)", () => {
    const s = makeSession();
    const p = parseScript("grep vis; cat");
    if (!p.ok) throw new Error(p.error);
    expect(s.runScript(p.script, { stdin: "scanner\nvisiter\n" })).toEqual({ stdout: "visiter\n", stderr: "", exitCode: 0, clear: false });
  });
});
