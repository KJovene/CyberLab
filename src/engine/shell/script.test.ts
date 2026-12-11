import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import { makeSession } from "../testing/fixtures";
import { MAX_NESTING, MAX_SCRIPT_COMMANDS } from "./limits";
import type { ShellSession } from "./session";

/** Écrit un fichier de recrue (0644 recrue:recrue, comme un fichier enregistré depuis l'onglet Code). */
function put(s: ShellSession, path: string, content: string, mode?: number): void {
  const abs = path.startsWith("/") ? path : `/home/recrue/${path}`;
  s.world.attacker.vfs.write(abs, content, { cred: s.cred });
  if (mode !== undefined) s.world.attacker.vfs.chmod(abs, mode);
}

const LOOP = 'for h in $(cat hosts); do ping -c1 $h > /dev/null && echo "$h ok"; done\n';

describe("scripts : exécution", () => {
  it("bash et sh exécutent un script (boucle, substitution, tube vers /dev/null, &&)", () => {
    const s = makeSession();
    put(s, "hosts", "10.10.0.10\n10.10.0.99\n");
    put(s, "s.sh", LOOP);
    expect(s.execute("bash s.sh")).toMatchObject({ stdout: "10.10.0.10 ok\n", exitCode: 1 });
    expect(s.execute("sh s.sh").stdout).toBe("10.10.0.10 ok\n");
  });

  it("./f exige le droit d'exécution ; bash f non", () => {
    const s = makeSession();
    put(s, "s.sh", "#!/bin/bash\necho bonjour\n");
    expect(s.execute("./s.sh")).toMatchObject({ stdout: "", stderr: "bash: ./s.sh: Permission denied", exitCode: 126 });
    expect(s.execute("bash s.sh").stdout).toBe("bonjour\n");
    s.execute("chmod +x s.sh");
    expect(s.execute("./s.sh")).toMatchObject({ stdout: "bonjour\n", exitCode: 0 });
    expect(s.execute("/home/recrue/s.sh").stdout).toBe("bonjour\n");
    expect(s.execute("cd /tmp; ~/s.sh").stdout).toBe("bonjour\n");
  });

  it("fichier absent, dossier, fichier illisible : messages et codes de bash", () => {
    const s = makeSession();
    expect(s.execute("./absent.sh")).toMatchObject({ stderr: "bash: ./absent.sh: No such file or directory", exitCode: 127 });
    expect(s.execute("bash absent.sh")).toMatchObject({ stderr: "bash: absent.sh: No such file or directory", exitCode: 127 });
    expect(s.execute("bash notes")).toMatchObject({ stderr: "bash: notes: Is a directory", exitCode: 126 });
    put(s, "/tmp/secret.sh", "echo secret\n", 0o711);
    s.world.attacker.vfs.chown("/tmp/secret.sh", 0, 0);
    expect(s.execute("bash /tmp/secret.sh")).toMatchObject({ stdout: "", stderr: "bash: /tmp/secret.sh: Permission denied", exitCode: 126 });
    expect(s.execute("/tmp/secret.sh")).toMatchObject({ stdout: "", stderr: "bash: /tmp/secret.sh: Permission denied", exitCode: 126 });
    expect(s.execute("source /tmp/secret.sh")).toMatchObject({ stdout: "", exitCode: 1 });
  });

  it("#! : bash et sh lus, autre interpréteur refusé avec un message", () => {
    const s = makeSession();
    put(s, "a.sh", "#!/bin/sh\necho sh\n", 0o755);
    put(s, "b.sh", "#!/usr/bin/env bash\necho env\n", 0o755);
    put(s, "c.py", "#!/usr/bin/python3\nprint('x')\n", 0o755);
    put(s, "d.sh", "echo sans\n", 0o755);
    expect(s.execute("./a.sh").stdout).toBe("sh\n");
    expect(s.execute("./b.sh").stdout).toBe("env\n");
    expect(s.execute("./c.py")).toMatchObject({
      stdout: "",
      stderr: "bash: ./c.py: (CyberLab) l'interpréteur « /usr/bin/python3 » n'est pas simulé : seuls #!/bin/bash et #!/bin/sh le sont.",
      exitCode: 126,
    });
    expect(s.execute("./d.sh").stdout).toBe("sans\n");
  });

  it("arguments : $0, $1…, $#, \"$@\" (chaque argument entier), $*", () => {
    const s = makeSession();
    put(s, "a.sh", 'echo "$0|$1|$2|$#"\nfor a in "$@"; do echo "[$a]"; done\nfor a in $*; do echo "<$a>"; done\necho "$*"\n', 0o755);
    expect(s.execute('bash a.sh x "y z"').stdout).toBe("a.sh|x|y z|2\n[x]\n[y z]\n<x>\n<y>\n<z>\nx y z\n");
    expect(s.execute("./a.sh").stdout).toBe("./a.sh|||0\n\n");
    expect(s.execute("bash -c 'echo $0 a reçu $1' test bonjour").stdout).toBe("test a reçu bonjour\n");
  });

  it("exit n ne termine que le script ; variables, cd et umask du script ne ressortent pas", () => {
    const s = makeSession();
    put(s, "e.sh", "echo a\nexit 3\necho b\n");
    expect(s.execute('bash e.sh; echo "code $?"').stdout).toBe("a\ncode 3\n");
    put(s, "v.sh", "X=1\ncd /tmp\numask 077\necho \"[$X] $(pwd)\"\n");
    expect(s.execute('bash v.sh; echo "[$X] $(pwd) $(umask)"').stdout).toBe("[1] /tmp\n[] /home/recrue 0022\n");
    expect(s.shellDepth).toBe(1);
  });

  it("le script ne voit que les variables exportées", () => {
    const s = makeSession();
    put(s, "show.sh", 'echo "[$Y]"\n');
    expect(s.execute("Y=2; bash show.sh").stdout).toBe("[]\n");
    expect(s.execute("export Y; bash show.sh").stdout).toBe("[2]\n");
    expect(s.execute("Z=3 bash show.sh; Y=4 bash show.sh").stdout).toBe("[2]\n[4]\n");
  });

  it("source et . exécutent dans le shell courant (variables, cd, arguments)", () => {
    const s = makeSession();
    put(s, "v.sh", 'X=1\ncd /tmp\necho "arg:$1"\n');
    expect(s.execute("source v.sh a; echo $X; pwd").stdout).toBe("arg:a\n1\n/tmp\n");
    s.execute("cd; unset X");
    expect(s.execute(". ./v.sh; echo $X; pwd").stdout).toBe("arg:\n1\n/tmp\n");
    expect(s.execute("source")).toMatchObject({ stderr: "bash: source: filename argument required\nsource: usage: source filename [arguments]", exitCode: 2 });
    expect(s.execute("source absent")).toMatchObject({ stderr: "bash: absent: No such file or directory", exitCode: 1 });
  });

  it("commentaires, lignes vides, \\ en fin de ligne, boucle for sur plusieurs lignes", () => {
    const s = makeSession();
    put(s, "m.sh", '#!/bin/bash\n# commentaire\n\nfor i in 1 2 \\\n  3; do\n  echo "n$i"   # fin\ndone\necho \\\n  fin\n');
    expect(s.execute("bash m.sh")).toMatchObject({ stdout: "n1\nn2\nn3\nfin\n", stderr: "", exitCode: 0 });
  });

  it("erreurs signalées avec la ligne du script, comme bash", () => {
    const s = makeSession();
    put(s, "x.sh", "echo a\nfoo\ncd /absent\nfor i in 1; do\n  bar\ndone\necho $(baz)\n", 0o755);
    const r = s.execute("./x.sh");
    expect(r.stdout).toBe("a\n\n");
    expect(r.stderr).toBe(
      [
        "./x.sh: line 2: foo: command not found",
        "(CyberLab) Tape « help » pour voir les commandes disponibles.",
        "./x.sh: line 3: cd: /absent: No such file or directory",
        "./x.sh: line 5: bar: command not found",
        "(CyberLab) Tape « help » pour voir les commandes disponibles.",
        "./x.sh: line 7: baz: command not found",
        "(CyberLab) Tape « help » pour voir les commandes disponibles.",
      ].join("\n"),
    );
    // Lancé par bash : le nom du script tel que donné.
    expect(s.execute("bash x.sh 2>&1 | grep -c 'x.sh: line'").stdout).toBe("4\n");
  });

  it("erreur de syntaxe : les lignes d'avant s'exécutent, le script s'arrête (code 2)", () => {
    const s = makeSession();
    put(s, "x.sh", "echo a\necho )\necho b\n");
    expect(s.execute("bash x.sh; echo code $?")).toMatchObject({
      stdout: "a\ncode 2\n",
      stderr: "x.sh: line 2: syntax error near unexpected token `)'\nx.sh: line 2: `echo )'",
    });
    put(s, "q.sh", 'echo a\necho "b\necho c\n');
    expect(s.execute("bash q.sh")).toMatchObject({ stdout: "a\n", stderr: "q.sh: line 2: unexpected EOF while looking for matching `\"'", exitCode: 2 });
    put(s, "f.sh", "echo a\nfor i in 1; do\necho b\n");
    expect(s.execute("bash f.sh")).toMatchObject({ stdout: "a\n", stderr: "f.sh: line 4: syntax error: unexpected end of file", exitCode: 2 });
  });

  it("structures non simulées (if, while, case, fonctions) : message avec la ligne, script arrêté", () => {
    const s = makeSession();
    put(s, "i.sh", "echo a\nif true; then echo b; fi\necho c\n");
    expect(s.execute("bash i.sh")).toMatchObject({ stdout: "a\n", stderr: "i.sh: line 2: (CyberLab) le mot-clé « if » n'est pas simulé.", exitCode: 2 });
    put(s, "w.sh", "while true; do echo x; done\n");
    expect(s.execute("bash w.sh").stderr).toBe("w.sh: line 1: (CyberLab) le mot-clé « while » n'est pas simulé.");
    put(s, "fn.sh", "echo a\nsalut() {\n  echo x\n}\n");
    expect(s.execute("bash fn.sh")).toMatchObject({ stdout: "a\n", stderr: "fn.sh: line 2: (CyberLab) les fonctions ne sont pas simulées.", exitCode: 2 });
  });

  it("développement impossible : le script s'arrête, la ligne continue", () => {
    const s = makeSession();
    put(s, "u.sh", "echo a\necho ${X?vide}\necho b\n");
    expect(s.execute("bash u.sh; echo apres")).toMatchObject({ stdout: "a\napres\n", stderr: "u.sh: line 2: X: vide" });
  });

  it("sortie redirigée, tube, entrée standard", () => {
    const s = makeSession();
    put(s, "o.sh", "echo un\necho deux >&2\necho trois\n");
    expect(s.execute("bash o.sh > out 2>/dev/null; cat out").stdout).toBe("un\ntrois\n");
    expect(s.execute("bash o.sh 2>&1 | wc -l").stdout).toBe("3\n");
    put(s, "in.sh", "tr a-z A-Z\n");
    expect(s.execute("echo abc | bash in.sh").stdout).toBe("ABC\n");
  });

  it("événement script_run (machine, chemin absolu, utilisateur) à chaque exécution", () => {
    const s = makeSession();
    put(s, "e.sh", "true\n", 0o755);
    s.execute("bash e.sh; ./e.sh; source e.sh");
    const runs = s.events.all().filter((e) => e.type === "script_run");
    const run = { type: "script_run", host: "10.10.0.2", path: "/home/recrue/e.sh", user: "recrue" };
    expect(runs).toEqual([run, run, run]);
    expect(s.events.some((e) => e.type === "file_read" && e.path === "/home/recrue/e.sh")).toBe(true);
  });

  it("événement script_ended à la fin de chaque script, imbrications et arrêts compris", () => {
    const s = makeSession();
    put(s, "in.sh", "echo x > /tmp/in\n", 0o755);
    put(s, "out.sh", "bash in.sh\necho y > /tmp/out\n", 0o755);
    s.execute("./out.sh; echo z > /tmp/z");
    const marks = s.events
      .all()
      .filter((e) => e.type === "script_run" || e.type === "script_ended" || (e.type === "file_created" && e.path.startsWith("/tmp/")))
      .map((e) => `${e.type} ${"path" in e ? e.path : ""}`);
    expect(marks).toEqual([
      "script_run /home/recrue/out.sh",
      "script_run /home/recrue/in.sh",
      "file_created /tmp/in",
      "script_ended /home/recrue/in.sh",
      "file_created /tmp/out",
      "script_ended /home/recrue/out.sh",
      "file_created /tmp/z",
    ]);
    // Erreur de syntaxe, exit, source : la fin est toujours notée.
    put(s, "bad.sh", "echo a\nfor x in; do\n", 0o755);
    put(s, "quit.sh", "exit 3\necho jamais\n", 0o755);
    s.execute("./bad.sh; ./quit.sh; source quit.sh");
    const runs = s.events.all().filter((e) => e.type === "script_run").length;
    const ends = s.events.all().filter((e) => e.type === "script_ended").length;
    expect(ends).toBe(runs);
    expect(s.events.all().at(-1)).toMatchObject({ type: "script_ended", path: "/home/recrue/quit.sh", user: "recrue", host: "10.10.0.2" });
  });

  it("un script n'ouvre aucun shell ni mode interactif (ssh, su, mot de passe de sudo)", () => {
    const s = makeSession();
    put(s, "o.sh", "ssh admin@10.10.0.10\nsu root\nsudo cat /etc/shadow\nwhoami\n");
    const r = s.execute("bash o.sh");
    expect(r.stdout).toBe("recrue\n");
    expect(r.stderr).toContain("seule sur sa ligne");
    expect(s.inMode()).toBe(false);
    expect(s.shellDepth).toBe(1);
  });
});

describe("scripts : aide", () => {
  it("man bash, help source, bash seul et lancement indirect expliqués", () => {
    const s = makeSession();
    const man = s.execute("man bash").stdout;
    expect(man).toContain("chmod +x");
    expect(man).toContain("$#");
    expect(s.execute("help source").stdout).toContain("source: source fichier [argument...]");
    expect(s.execute("help .").stdout).toContain("shell courant");
    expect(s.execute("bash")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("bash interactif imbriqué n'est pas simulé") });
    expect(s.execute("bash -x a.sh").stderr).toContain("-x");
    expect(s.execute("type source; which bash").stdout).toBe("source is a shell builtin\n/usr/bin/bash\n");
    put(s, "a.sh", "echo a\n");
    expect(s.execute("echo a.sh | xargs bash").stderr).toContain("(CyberLab) un script lancé par un autre programme");
    expect(s.execute("help").stdout).toMatch(/bash +Exécute un script/);
  });
});

describe("scripts : bornes (Review Focus 4)", () => {
  it("un script qui se lance lui-même s'arrête à 8 niveaux, avec un message clair", () => {
    const s = makeSession();
    put(s, "a.sh", "echo tour\n./a.sh\necho jamais\n", 0o755);
    const t = Date.now();
    const r = s.execute("./a.sh; echo suite");
    expectQuick(Date.now() - t, 2000);
    expect(r.stdout).toBe("tour\n".repeat(8));
    expect(r.stderr).toBe("bash: (CyberLab) niveau d'imbrication des scripts (bash, ./script, source) limité à 8");
    expect(r.exitCode).toBe(1);
    put(s, "b.sh", "source b.sh\n");
    expect(s.execute("source b.sh").stderr).toContain("limité à 8");
  });

  it("un éventail de scripts est borné par le nombre de commandes de la ligne", () => {
    const s = makeSession();
    put(s, "leaf.sh", "true\n".repeat(200));
    put(s, "fan.sh", "bash leaf.sh\n".repeat(200));
    const r = s.execute("bash fan.sh; echo suite");
    expect(r.stderr).toBe(`bash: (CyberLab) nombre de commandes exécutées par les scripts limité à ${MAX_SCRIPT_COMMANDS}`);
    expect(r.stdout).toBe("");
  });

  it("boucles d'un script comptées avec celles de la ligne ; budget de rejeu respecté", () => {
    const s = makeSession();
    put(s, "l.sh", "for i in {1..600}; do :; done\n");
    expect(s.execute("bash l.sh; bash l.sh").stderr).toBe("bash: (CyberLab) nombre d'itérations de boucle limité à 1000");
    let calls = 0;
    const stopping = makeSession(undefined, { shouldStop: () => ++calls > 50 });
    put(stopping, "l.sh", "for i in {1..600}; do :; done\n");
    expect(() => stopping.execute("bash l.sh")).toThrow("Budget de rejeu dépassé.");
  });

  it("boucles imbriquées à l'extrême : message, pas de débordement de pile", () => {
    const s = makeSession();
    put(s, "n.sh", "for a in b; do\n".repeat(3000) + "true\n" + "done\n".repeat(3000));
    expect(s.execute("bash n.sh")).toMatchObject({ stderr: "n.sh: line 33: (CyberLab) boucles for imbriquées limitées à 32.", exitCode: 2 });
  });

  it("script trop long refusé", () => {
    const s = makeSession();
    put(s, "big.sh", "#".repeat(100_001));
    expect(s.execute("bash big.sh")).toMatchObject({ stderr: "bash: big.sh: (CyberLab) script trop long (100000 caractères au plus)", exitCode: 126 });
  });
});

describe("fix round 1 : imbrication globale (P7-R20) et sémantique des scripts", () => {
  const NESTED = `bash: (CyberLab) niveau d'imbrication (scripts, bash -c, source, $(…), for, xargs, find -exec) limité à ${MAX_NESTING}`;

  it("bash -c / sh -c qui se relancent par une variable exportée : borne, aucune exception, la session continue", () => {
    const s = makeSession();
    for (const line of [`export X='bash -c "$X"'; bash -c "$X"; echo jamais`, `export Y='sh -c "$Y"'; sh -c "$Y"; echo jamais`]) {
      const r = s.execute(line);
      expect(r).toMatchObject({ stdout: "", exitCode: 1 });
      expect(r.stderr).toContain("limité à");
    }
    expect(s.execute("echo vivant").stdout).toBe("vivant\n");
  });

  it("profondeur pilotée par une variable temporaire : même borne déterministe", () => {
    const s = makeSession();
    const r = s.execute(`export X='[ \${#N} -lt 4000 ] && N=x\$N bash -c "\$X"; true'; bash -c "$X"; echo fin`);
    expect(r).toMatchObject({ stdout: "", exitCode: 1 });
    expect(r.stderr).toContain("limité à");
    // En dessous de la borne : terminé normalement.
    expect(s.execute(`export X='[ \${#N} -lt 5 ] && N=x\$N bash -c "\$X"; true'; bash -c "$X"; echo fin`).stdout).toBe("fin\n");
  });

  it("chaînes mêlant source, bash -c, $(…) et for : une seule borne globale", () => {
    const s = makeSession();
    const nest = (inner: string) => "for a in b; do ".repeat(30) + inner + "; done".repeat(30) + "\n";
    put(s, "k.sh", nest("echo $(source k.sh)"));
    put(s, "m.sh", nest("bash -c 'bash m.sh'"));
    put(s, "z.sh", 'export Z=\'echo $(bash -c "$Z")\'; bash -c "$Z"\n');
    for (const line of ["bash k.sh", "bash m.sh", "echo $(echo $(echo $(bash k.sh)))"]) {
      const r = s.execute(line);
      expect(r.stderr, line).toBe(NESTED);
      expect(r.exitCode, line).toBe(1);
    }
    // Sans boucle : la borne propre aux scripts (8, bash -c compris) arrive la première.
    expect(s.execute("bash z.sh").stderr).toBe("bash: (CyberLab) niveau d'imbrication des scripts (bash, ./script, source) limité à 8");
  });

  it("travail de la ligne épuisé dans un script : la ligne s'arrête (pas un message par script)", () => {
    const s = makeSession();
    put(s, "b.sh", ("#".repeat(999) + "\n").repeat(99) + "true\n");
    put(s, "a.sh", "bash b.sh\n".repeat(9_999));
    const r = s.execute("bash a.sh; echo fin");
    expect(r.stdout).toBe("");
    expect(r.stderr.split("\n")).toHaveLength(1);
    expect(r.stderr).toContain("(CyberLab) arrêt");
  });

  it("messages CyberLab préfixés par la ligne ; set -e, shift, read… arrêtent le script", () => {
    const s = makeSession();
    put(s, "o.sh", "echo a\nssh admin@10.10.0.10\necho b\n");
    expect(s.execute("bash o.sh").stderr).toMatch(/^o\.sh: line 2: \(CyberLab\) tape « ssh » seule sur sa ligne/);
    put(s, "se.sh", "set -e\nfalse\necho after\n");
    expect(s.execute("bash se.sh")).toMatchObject({ stdout: "", stderr: "se.sh: line 1: (CyberLab) « set -e » n'est pas simulé dans un script : le script s'arrête.", exitCode: 2 });
    put(s, "sh2.sh", "echo $1\nshift\necho $1\n");
    expect(s.execute("bash sh2.sh a b")).toMatchObject({ stdout: "a\n", stderr: "sh2.sh: line 2: (CyberLab) « shift » n'est pas simulé dans un script : le script s'arrête.", exitCode: 2 });
    put(s, "r.sh", "read x\necho got $x\n");
    expect(s.execute("echo hi | bash r.sh; echo suite")).toMatchObject({ stdout: "suite\n", stderr: "r.sh: line 1: (CyberLab) « read » n'est pas simulé dans un script : le script s'arrête." });
    // À l'invite, rien ne change.
    expect(s.execute("set").stderr).toContain("la commande « set » n'est pas simulée");
  });

  it("bash - < f, bash < f, cat f | bash : le script est lu sur l'entrée standard", () => {
    const s = makeSession();
    put(s, "ri.sh", "echo un\nfoo\n");
    for (const line of ["bash - < ri.sh", "bash < ri.sh", "cat ri.sh | bash", "cat ri.sh | sh -"]) {
      expect(s.execute(line), line).toMatchObject({ stdout: "un\n", stderr: expect.stringMatching(/^(bash|sh): line 2: foo: command not found/) });
    }
    expect(s.execute("bash").stderr).toContain("interactif imbriqué");
  });

  it("sudo ./f et sudo /chemin/x.sh : même message que sudo bash f", () => {
    const s = makeSession();
    put(s, "k.sh", "whoami\n", 0o755);
    s.world.attacker.vfs.write("/etc/sudoers", "recrue ALL=(ALL) NOPASSWD: ALL\n");
    for (const line of ["sudo bash k.sh", "sudo ./k.sh", "sudo /home/recrue/k.sh"]) {
      expect(s.execute(line).stderr, line).toContain("(CyberLab) un script lancé par un autre programme");
    }
  });

  it("#!/bin/bash -e : les options de l'interpréteur ne sont pas simulées", () => {
    const s = makeSession();
    put(s, "shb.sh", "#!/bin/bash -e\necho hi\n", 0o755);
    expect(s.execute("./shb.sh")).toMatchObject({
      stdout: "",
      stderr: "bash: ./shb.sh: (CyberLab) les options de l'interpréteur (« #!/bin/bash -e ») ne sont pas simulées : écris #!/bin/bash seul.",
      exitCode: 126,
    });
  });
});

describe("fix round 2 : profondeurs explicites (P7-R23), préfixes, lancements indirects", () => {
  it("$((…)) à travers des variables : chaînes longues évaluées sans récursion, imbrication bornée (256 en tout)", () => {
    const s = makeSession();
    s.execute("U=+1; U=$U$U; U=$U$U; U=$U$U; U=$U$U; U=$U$U; U=$U$U; U=$U$U; U=$U$U; U=$U$U; U=$U$U");
    for (let i = 0; i < 16; i++) s.execute(`A${i}=A${i + 1}$U`);
    s.execute("A16=1");
    expect(s.execute("echo $((A1)); echo $((A8))")).toMatchObject({ stdout: `${15 * 1024 + 1}\n${8 * 1024 + 1}\n`, stderr: "", exitCode: 0 });
    for (let i = 0; i < 16; i++) s.execute(`B${i}='${"- ".repeat(60)}B${i + 1}'`);
    s.execute("B16=1");
    const r = s.execute("echo $((B0)); echo jamais");
    expect(r).toMatchObject({ stdout: "", exitCode: 1 });
    expect(r.stderr).toContain("limité à 256");
  });

  it("accolades : imbrication limitée à 64, balayage linéaire (pas d'explosion de temps ni de mémoire)", () => {
    const s = makeSession();
    const nested = s.execute("echo " + "{a,".repeat(100) + "b" + "}".repeat(100));
    expect(nested).toMatchObject({ stdout: "", exitCode: 1, stderr: "bash: (CyberLab) niveau d'imbrication des accolades limité à 64" });
    expect(s.execute("echo " + "{a,".repeat(5) + "b" + "}".repeat(5)).stdout).toBe("a a a a a b\n");
    put(s, "nc.sh", "echo " + "{".repeat(2000) + "}".repeat(2000) + "\n");
    const t = Date.now();
    expect(s.execute("bash nc.sh").stdout).toBe("{".repeat(2000) + "}".repeat(2000) + "\n");
    put(s, "nn.sh", "echo " + "{a,".repeat(1000) + "b" + "}".repeat(1000) + "\n");
    expect(s.execute("bash nn.sh").stderr).toBe("bash: (CyberLab) niveau d'imbrication des accolades limité à 64");
    expectQuick(Date.now() - t, 2000);
  });

  it("accolades côte à côte : seule l'imbrication compte pour 64 ; nombre de groupes d'un mot borné à part", () => {
    const s = makeSession();
    expect(s.execute("echo " + "{1..1}".repeat(65)).stdout).toBe("1".repeat(65) + "\n");
    expect(s.execute("echo " + "{a,".repeat(64) + "b" + "}".repeat(64) + " | wc -w").stdout).toBe("65\n");
    expect(s.execute("echo " + "{a,".repeat(65) + "b" + "}".repeat(65)).stderr).toBe("bash: (CyberLab) niveau d'imbrication des accolades limité à 64");
    put(s, "g.sh", "echo " + "{1..1}".repeat(600) + "\n");
    expect(s.execute("bash g.sh").stderr).toBe("bash: (CyberLab) nombre de groupes d'accolades d'un mot limité à 256");
  });

  it("ligne trop longue au milieu d'une chaîne sur plusieurs lignes : message de longueur", () => {
    const s = makeSession();
    put(s, "q.sh", 'echo avant\necho "debut\n' + "x".repeat(5000) + '\nfin"\n');
    expect(s.execute("bash q.sh")).toMatchObject({ stdout: "avant\n", stderr: "q.sh: line 3: (CyberLab) ligne limitée à 4096 caractères", exitCode: 2 });
  });

  it("ligne de script limitée à 4096 caractères : le script s'arrête à cette ligne", () => {
    const s = makeSession();
    put(s, "long.sh", "echo avant\necho " + "x".repeat(5000) + "\necho apres\n");
    expect(s.execute("bash long.sh")).toMatchObject({ stdout: "avant\n", stderr: "long.sh: line 2: (CyberLab) ligne limitée à 4096 caractères", exitCode: 2 });
    expect(s.execute(`X=$(printf 'y%.0s' {1..900}); bash -c "echo ok; echo $X$X$X$X$X"`).stderr).toBe("bash: line 2: (CyberLab) ligne limitée à 4096 caractères".replace("line 2", "line 1"));
  });

  it("find et test : ! et parenthèses limités à 64 niveaux, longues chaînes évaluées sans récursion", () => {
    const s = makeSession();
    s.execute("N=$(printf '! %.0s' {1..900})");
    const f = s.execute("find /tmp $N -name x");
    expect(f.stderr).toBe("find: (CyberLab) expression trop imbriquée : 64 niveaux au plus (parenthèses, !, -not)");
    expect(f.exitCode).toBe(1);
    // Chaînes longues (1 800 mots) réellement évaluées, sans récursion.
    s.execute("L=$(printf ' -type d%.0s' {1..900}); O=$(printf ' -name x -o%.0s' {1..900})");
    expect(s.execute("echo $L | wc -w").stdout).toBe("1800\n");
    expect(s.execute("find /tmp $L -print").stdout).toBe("/tmp\n");
    expect(s.execute("find /tmp $O -name tmp -print").stdout).toBe("/tmp\n");
    expect(s.execute("find /tmp $O -name y -print").stdout).toBe("");
    const t = s.execute("[ $N 1 ]");
    expect(t).toMatchObject({ exitCode: 2, stderr: "bash: [: (CyberLab) expression trop imbriquée : 64 niveaux au plus (parenthèses, !)" });
    expect(s.execute("[ ! ! ! 1 ] && echo oui").stdout).toBe("");
    expect(s.execute("[ ! ! 1 ] && echo oui").stdout).toBe("oui\n");
  });

  it("bash -c, bash < f : préfixe « bash: line N: » une seule fois, aussi pour les messages CyberLab", () => {
    const s = makeSession();
    expect(s.execute("bash -c 'ssh admin@10.10.0.10; echo x'")).toMatchObject({ stdout: "x\n", stderr: expect.stringMatching(/^bash: line 1: \(CyberLab\) tape « ssh »/) });
    expect(s.execute("bash -c 'shift'").stderr).toBe("bash: line 1: (CyberLab) « shift » n'est pas simulé dans un script : le script s'arrête.");
    put(s, "o.sh", "echo a\nssh admin@10.10.0.10\n");
    expect(s.execute("bash < o.sh").stderr).toMatch(/^bash: line 2: \(CyberLab\) tape « ssh »/);
    expect(s.execute("cat o.sh | sh").stderr).toMatch(/^sh: line 2: \(CyberLab\) tape « ssh »/);
  });

  it("sudo bash -c, find -exec bash -c, xargs bash -c : lancement indirect expliqué", () => {
    const s = makeSession();
    s.world.attacker.vfs.write("/etc/sudoers", "recrue ALL=(ALL) NOPASSWD: ALL\n");
    for (const line of ["sudo bash -c whoami", "find /tmp -maxdepth 0 -exec bash -c 'echo hi' \\;", "echo x | xargs bash -c 'echo hi'", "echo x | xargs sh -c 'echo $0'"]) {
      expect(s.execute(line).stderr, line).toContain("(CyberLab) un script lancé par un autre programme");
    }
    expect(s.execute("bash -c").stderr).toBe("bash: -c: option requires an argument");
  });
});

