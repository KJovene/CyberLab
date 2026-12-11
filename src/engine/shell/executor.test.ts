import { describe, expect, it } from "vitest";
import { makeSession, makeSshWorld, TEST_PRIVATE_KEY } from "../testing/fixtures";
import { sshPublicKey } from "../services/ssh";
import { MAX_OUTPUT } from "../limits";
import { MAX_FILE_SIZE } from "../world/vfs";
import { CLEAR_SEQUENCE } from "../commands/text";
import { parseScript } from "./parser";
import { outputChunks } from "./session";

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
    expect(s.execute("cat absent; echo x")).toMatchObject({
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
    expect(s.execute("cat absent 2>/dev/null")).toEqual({ stdout: "", stderr: "", exitCode: 1, clear: false, chunks: [] });
    expect(s.execute("cat < /dev/null")).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false, chunks: [] });
    expect(s.events.some((e) => e.type === "file_read" && e.path === "/dev/null")).toBe(false);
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
    expect(s.execute("echo erreur >&2")).toMatchObject({ stdout: "", stderr: "erreur", exitCode: 0, clear: false });
    expect(s.execute("cat absent 2>> g; cat g").stdout).toBe("Bienvenuecat: absent: No such file or directory\ncat: absent: No such file or directory\n");
  });

  it("une redirection impossible empêche la commande, code 1", () => {
    const s = makeSession();
    expect(s.execute("cat < absent")).toMatchObject({ stdout: "", stderr: "bash: absent: No such file or directory", exitCode: 1, clear: false });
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

describe("exécuteur : développements", () => {
  it("$, affectations et substitutions sont exécutés ; les formes protégées restent littérales", () => {
    const s = makeSession();
    expect(out(s, "A=1; echo $A ${A} \"$(echo x)\" `echo y`")).toBe("1 1 x y\n");
    expect(out(s, "A=1 ls notes")).toBe("todo.txt\n");
    s.execute("F=sortie; echo a > $F");
    expect(out(s, "cat sortie")).toBe("a\n");
    expect(out(s, "echo '$HOME' \\$x \"a$\" $")).toBe("$HOME $x a$ $\n");
  });

  it("redirection vers un mot vide ou multiple : ambiguous redirect", () => {
    const s = makeSession();
    expect(s.execute("echo a > $NOPE")).toMatchObject({ stderr: "bash: $NOPE: ambiguous redirect", exitCode: 1 });
    expect(s.execute('L="a b"; echo a > $L')).toMatchObject({ stderr: "bash: $L: ambiguous redirect", exitCode: 1 });
    expect(out(s, 'echo z > "$L"; cat "a b"')).toBe("z\n");
  });

  it("la sortie d'une affectation seule : rien ; redirection seule : crée le fichier", () => {
    const s = makeSession();
    expect(s.execute("A=$(echo x)")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    s.execute("> vide");
    expect(s.currentHost.vfs.read("/home/recrue/vide")).toBe("");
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
    expect(s.runScript(p.script, { stdin: "scanner\nvisiter\n" })).toMatchObject({ stdout: "visiter\n", stderr: "", exitCode: 0, clear: false });
  });
});

describe("ordre des sorties (chunks)", () => {
  it("les erreurs d'une commande s'affichent avant la sortie des suivantes", () => {
    const s = makeSession();
    expect(s.execute("cat absent; echo x").chunks).toEqual([
      { stream: "stderr", text: "cat: absent: No such file or directory" },
      { stream: "stdout", text: "x\n" },
    ]);
    s.currentHost.vfs.mkdirp("/home/recrue/a");
    s.currentHost.vfs.mkdirp("/home/recrue/b");
    s.currentHost.vfs.write("/home/recrue/a/1", "");
    s.currentHost.vfs.write("/home/recrue/b/2", "");
    const r = s.execute("ls a; ls nope; ls b");
    expect(r.chunks).toEqual([
      { stream: "stdout", text: "1\n" },
      { stream: "stderr", text: "ls: cannot access 'nope': No such file or directory" },
      { stream: "stdout", text: "2\n" },
    ]);
    // Champs dérivés : toute la sortie, puis toutes les erreurs.
    expect(r.stdout).toBe("1\n2\n");
    expect(r.stderr).toBe("ls: cannot access 'nope': No such file or directory");
  });

  it("des sorties consécutives du même flux sont regroupées", () => {
    const s = makeSession();
    expect(s.execute("echo a; echo b; cat x; cat y").chunks).toEqual([
      { stream: "stdout", text: "a\nb\n" },
      { stream: "stderr", text: "cat: x: No such file or directory\ncat: y: No such file or directory" },
    ]);
  });

  it("outputChunks : sortie puis erreurs pour une sortie sans chunks (modes interactifs)", () => {
    expect(outputChunks({ stdout: "o\n", stderr: "e", exitCode: 0, clear: false })).toEqual([
      { stream: "stdout", text: "o\n" },
      { stream: "stderr", text: "e" },
    ]);
    expect(outputChunks({ stdout: "", stderr: "", exitCode: 0, clear: false })).toEqual([]);
  });

  it("erreurs bornées pour toute la ligne, comme la sortie", () => {
    const s = makeSession();
    s.registry.register({ name: "bavard", summary: "", manual: { synopsis: [], description: [], examples: [] }, run: () => ({ stdout: "", stderr: "e".repeat(MAX_OUTPUT - 10), exitCode: 1 }) });
    const r = s.execute("bavard; bavard; bavard");
    expect(r.stderr.length).toBeLessThanOrEqual(MAX_OUTPUT + 100);
    expect(r.stderr).toContain("(CyberLab) sortie tronquée à 1 Mio");
  });
});

describe("clear dans une ligne", () => {
  it("clear; ls : l'écran est vidé, puis la suite s'affiche", () => {
    const s = makeSession();
    const r = s.execute("cat absent; echo a; clear; echo b");
    expect(r).toMatchObject({ clear: true, stdout: "b\n", stderr: "", chunks: [{ stream: "stdout", text: "b\n" }] });
  });

  it("clear redirigé ou dans un tube : la séquence d'échappement, sans vider l'écran", () => {
    const s = makeSession();
    expect(s.execute("clear > f")).toMatchObject({ clear: false, stdout: "" });
    expect(s.currentHost.vfs.read("/home/recrue/f")).toBe(CLEAR_SEQUENCE);
    expect(s.execute("clear | cat")).toMatchObject({ clear: false, stdout: CLEAR_SEQUENCE });
  });
});

describe("redirections : cas particuliers", () => {
  it("un 2> placé avant reçoit l'erreur de redirection", () => {
    const s = makeSession();
    expect(s.execute("cat 2>/dev/null < absent")).toEqual({ stdout: "", stderr: "", exitCode: 1, clear: false, chunks: [] });
    s.execute("cat 2>err < absent");
    expect(out(s, "cat err")).toBe("bash: absent: No such file or directory\n");
    // Placé après, il n'est pas encore appliqué.
    expect(s.execute("cat < absent 2>/dev/null").stderr).toBe("bash: absent: No such file or directory");
  });

  it("erreur d'écriture (disque plein) envoyée vers la destination des erreurs", () => {
    const s = makeSession();
    s.registry.register({ name: "gros", summary: "", manual: { synopsis: [], description: [], examples: [] }, run: () => ({ stdout: "x".repeat(MAX_FILE_SIZE + 1), exitCode: 0 }) });
    expect(s.execute("gros > f")).toMatchObject({ stderr: "gros: write error: No space left on device", exitCode: 1 });
    expect(s.execute("gros > f 2>/dev/null")).toMatchObject({ stderr: "", exitCode: 1 });
  });

  it("> \"\" : nom de fichier vide", () => {
    expect(makeSession().execute('echo a > ""')).toMatchObject({ stderr: "bash: : No such file or directory", exitCode: 1 });
  });

  it("/dev/stdout, /dev/stderr, /dev/fd/1, /dev/fd/2 comme dans bash", () => {
    const s = makeSession();
    expect(s.execute("echo a > /dev/stderr")).toMatchObject({ stdout: "", stderr: "a" });
    expect(s.execute("echo a > /dev/fd/2")).toMatchObject({ stdout: "", stderr: "a" });
    expect(out(s, "ls nope 2>/dev/stdout | grep -c cannot")).toBe("1\n");
    expect(out(s, "ls nope 2>/dev/fd/1 | grep -c cannot")).toBe("1\n");
    expect(s.execute("echo a 2>/dev/null >/dev/stderr")).toMatchObject({ stdout: "", stderr: "" });
    expect(s.execute("echo a >> /dev/stdout")).toMatchObject({ stdout: "a\n" });
    expect(s.currentHost.vfs.stat("/dev/stdout")).toBeNull();
  });

  it("/dev/null existe aussi comme fichier pour les commandes", () => {
    const s = makeSession();
    expect(s.execute("cat /dev/null")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(out(s, "ls /dev/null")).toBe("/dev/null\n");
    expect(out(s, "ls /dev")).toBe("null\n");
    expect(s.execute("cat mission.txt > /dev/null; cat /dev/null")).toMatchObject({ stdout: "", exitCode: 0 });
  });
});

describe("état du shell et sous-shells", () => {
  it("cd dans un tube ne change pas le dossier courant", () => {
    const s = makeSession();
    expect(s.execute("cd /tmp | cat")).toMatchObject({ stdout: "", exitCode: 0 });
    expect(s.cwd).toBe("/home/recrue");
    expect(s.execute("cd /nope | cat").stderr).toBe("bash: cd: /nope: No such file or directory");
    s.execute("cd /tmp; true");
    expect(s.cwd).toBe("/tmp");
  });

  it("exit sur la machine d'attaque dans une liste : message, puis la ligne s'arrête", () => {
    const s = makeSession();
    expect(s.execute("echo a; exit; echo b")).toMatchObject({
      stdout: "a\nlogout\n(CyberLab) Tu es déjà sur ta machine.\n",
      exitCode: 0,
    });
    expect(s.remote).toBe(false);
    expect(s.execute("exit 3 && echo b")).toMatchObject({ stdout: "logout\n(CyberLab) Tu es déjà sur ta machine.\n", exitCode: 3 });
  });
});
