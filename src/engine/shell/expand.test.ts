import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";
import { expandHistory } from "./expand";
import { limitMessage, MAX_BRACE_ITEMS, MAX_LOOP_ITERATIONS, MAX_SUBSTITUTION_DEPTH } from "./limits";

const out = (s: ReturnType<typeof makeSession>, line: string) => s.execute(line).stdout;

/** Session avec des fichiers de test dans ~/logs. */
function withLogs() {
  const s = makeSession();
  const vfs = s.currentHost.vfs;
  vfs.mkdirp("/home/recrue/logs");
  vfs.write("/home/recrue/logs/a.log", "1\n2\n");
  vfs.write("/home/recrue/logs/b.log", "3\n");
  vfs.write("/home/recrue/logs/c.txt", "x\n");
  vfs.write("/home/recrue/logs/.cache.log", "caché\n");
  return s;
}

describe("variables", () => {
  it("affectation, $X, ${X}, guillemets doubles et simples", () => {
    expect(out(makeSession(), "X=1; echo $X ${X}b \"$X\" '$X'")).toBe("1 1b 1 $X\n");
  });

  it("$? : code de la dernière commande", () => {
    const s = makeSession();
    s.execute("false");
    expect(out(s, "echo $?")).toBe("1\n");
    expect(out(s, "echo $?")).toBe("0\n");
    expect(out(s, "cat absent; echo $?")).toBe("1\n");
    expect(out(s, "X=$(false); echo $?")).toBe("1\n");
    expect(out(s, "X=$(true); echo $?")).toBe("0\n");
  });

  it("variable inconnue : vide ; mot vide supprimé, \"\" gardé", () => {
    const s = makeSession();
    expect(out(s, "echo a $NOPE b")).toBe("a b\n");
    expect(out(s, 'printf "[%s]" "$NOPE" $NOPE; echo')).toBe("[]\n");
  });

  it("formes ${…} : défaut, longueur, préfixe et suffixe", () => {
    const s = makeSession();
    expect(out(s, "echo ${A:-defaut} ${A-x} ${#HOME}")).toBe("defaut x 12\n");
    expect(out(s, 'A=""; echo "[${A:-vide}] [${A-vide}] [${A:+plein}]"')).toBe("[vide] [] []\n");
    expect(out(s, "echo ${B:=val}; echo $B")).toBe("val\nval\n");
    expect(out(s, "F=rapport.final.txt; echo ${F%.txt} ${F%%.*} ${F#*.} ${F##*.}")).toBe("rapport.final rapport final.txt txt\n");
    expect(out(s, 'echo ${A:-"a  b"} ${A:-a  b}')).toBe("a  b a b\n");
    expect(s.execute("echo ${Z:?absent}; echo suite")).toMatchObject({ stdout: "suite\n", stderr: "bash: Z: absent" });
  });

  it("formes ${…} non simulées ou invalides : message clair, commande non exécutée", () => {
    const s = makeSession();
    expect(s.execute("echo ${HOME/a/b}")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("echo ${HOME/a/b}").stderr).toContain("(CyberLab)");
    expect(s.execute("echo ${HOME:1:2}").stderr).toContain("(CyberLab)");
    expect(s.execute("echo ${a b}")).toMatchObject({ stderr: "bash: ${a b}: bad substitution", exitCode: 1 });
  });

  it("$RANDOM et $$ non simulés (déterminisme)", () => {
    const s = makeSession();
    expect(s.execute("echo $RANDOM")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("echo $RANDOM").stderr).toContain("(CyberLab)");
    expect(s.execute("echo $$").stderr).toContain("(CyberLab)");
  });

  it("environnement initial et affectation dans l'environnement de la session", () => {
    const s = makeSession();
    expect(out(s, "echo $HOME $USER $LOGNAME $PWD $SHELL $HOSTNAME $TERM $LANG")).toBe(
      "/home/recrue recrue recrue /home/recrue /bin/bash kali xterm-256color C.UTF-8\n",
    );
    expect(out(s, "echo $PATH")).toBe("/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n");
    s.execute("X=abc");
    expect(s.env.get("X")).toBe("abc");
    expect(out(s, "X+=def; echo $X")).toBe("abcdef\n");
  });

  it("découpage en mots des développements hors guillemets seulement", () => {
    const s = makeSession();
    s.execute('L="a  b   c"');
    expect(out(s, "printf '<%s>' $L; echo")).toBe("<a><b><c>\n");
    expect(out(s, "printf '<%s>' \"$L\"; echo")).toBe("<a  b   c>\n");
    expect(out(s, "IFS=,; L=x,y,,z; printf '<%s>' $L; echo")).toBe("<x><y><><z>\n");
  });

  it("$'…' : séquences d'échappement ANSI-C ; $\"…\" comme \"…\"", () => {
    const s = makeSession();
    expect(out(s, "echo $'a\\tb\\n'c")).toBe("a\tb\nc\n");
    expect(out(s, "echo $'it\\'s'")).toBe("it's\n");
    expect(out(s, 'X=1; echo $"v=$X"')).toBe("v=1\n");
  });
});

describe("substitutions de commande", () => {
  it("$(…) et `…`, découpées hors guillemets, fins de ligne retirées", () => {
    const s = makeSession();
    expect(out(s, "echo $(echo a   b)")).toBe("a b\n");
    expect(out(s, "echo `whoami`")).toBe("recrue\n");
    expect(out(s, "echo \"[$(printf 'a\\n\\n\\n')]\"")).toBe("[a]\n");
    expect(out(s, 'echo "$(echo "$(echo "x y")")"')).toBe("x y\n");
  });

  it("sous-shell : ni cd, ni variables, ni exit ne sortent de la substitution", () => {
    const s = makeSession();
    expect(out(s, "echo $(cd /tmp; pwd); pwd")).toBe("/tmp\n/home/recrue\n");
    expect(out(s, "echo [$(Y=2; echo $Y)] [$Y]")).toBe("[2] []\n");
    expect(s.execute("echo a$(exit 3; echo jamais)b; echo $?")).toMatchObject({ stdout: "ab\n0\n" });
    expect(s.execute("X=$(exit 4); echo $?").stdout).toBe("4\n");
  });

  it("les erreurs d'une substitution s'affichent dans l'ordre, la sortie est capturée", () => {
    const s = makeSession();
    expect(s.execute("echo a; echo [$(cat absent)]").chunks).toEqual([
      { stream: "stdout", text: "a\n" },
      { stream: "stderr", text: "cat: absent: No such file or directory" },
      { stream: "stdout", text: "[]\n" },
    ]);
  });

  it(`imbrication bornée à ${MAX_SUBSTITUTION_DEPTH}`, () => {
    const s = makeSession();
    const nest = (n: number) => "$(echo ".repeat(n) + "x" + ")".repeat(n);
    expect(out(s, `echo ${nest(MAX_SUBSTITUTION_DEPTH)}`)).toBe("x\n");
    const r = s.execute(`echo ${nest(MAX_SUBSTITUTION_DEPTH + 1)}`);
    expect(r.stderr).toContain(limitMessage("niveau d'imbrication des substitutions", MAX_SUBSTITUTION_DEPTH));
    expect(r.stdout).not.toContain("x");
  });

  it("arithmétique $((…)) entière", () => {
    const s = makeSession();
    expect(out(s, "i=4; echo $((1+2*3)) $((i*2)) $(( (i+1) % 3 )) $((2**10)) $((-7/2)) $((i>3 && i<5))")).toBe("7 8 2 1024 -3 1\n");
    expect(s.execute("echo $((1/0))")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("echo $((1/0))").stderr).toContain("division by 0");
    expect(s.execute("echo $((i++))").stderr).toContain("(CyberLab)");
  });
});

describe("accolades, tilde, motifs", () => {
  it("accolades : listes, suites, imbrication, cas littéraux", () => {
    const s = makeSession();
    expect(out(s, "echo {a,b}{1,2}")).toBe("a1 a2 b1 b2\n");
    expect(out(s, "echo {1..5} {5..1..2} {a..c} {01..03}")).toBe("1 2 3 4 5 5 3 1 a b c 01 02 03\n");
    expect(out(s, "echo x{a,{b,c}}y {} {a} '{a,b}' {a,b")).toBe("xay xby xcy {} {a} {a,b} {a,b\n");
    expect(out(s, "X=1; echo {$X,2}")).toBe("1 2\n");
  });

  it(`accolades bornées à ${MAX_BRACE_ITEMS} mots`, () => {
    const r = makeSession().execute("echo {1..5000}");
    expect(r).toMatchObject({ stdout: "", stderr: limitMessage("nombre de mots produits par les accolades", MAX_BRACE_ITEMS), exitCode: 1 });
  });

  it("tilde", () => {
    const s = makeSession();
    expect(out(s, 'echo ~ ~/notes "~" x~ ~root')).toBe("/home/recrue /home/recrue/notes ~ x~ /root\n");
    expect(out(s, "D=~/notes; echo $D")).toBe("/home/recrue/notes\n");
  });

  it("motifs * ? […] ; sans correspondance le motif reste ; fichiers cachés exclus", () => {
    const s = withLogs();
    expect(out(s, "cat logs/*.log")).toBe("1\n2\n3\n");
    expect(out(s, "cd logs; ls *.txt; cd")).toBe("c.txt\n");
    expect(out(s, "cd logs; echo *.log ?.txt [ab].* [^a].log; cd")).toBe("a.log b.log c.txt a.log b.log b.log\n");
    expect(out(s, "echo *.inexistant")).toBe("*.inexistant\n");
    expect(out(s, "echo logs/'*'.log \"logs/*\"")).toBe("logs/*.log logs/*\n");
    expect(out(s, "echo logs/.*")).toBe("logs/.cache.log\n");
    expect(out(s, "echo /home/*/logs")).toBe("/home/recrue/logs\n");
    expect(out(s, "echo */")).toBe("logs/ notes/\n");
  });
});

describe("boucles for", () => {
  it("for i in 1 2 3", () => {
    expect(out(makeSession(), "for i in 1 2 3; do echo n$i; done")).toBe("n1\nn2\nn3\n");
  });

  it("sur un motif, avec des commandes qui lisent des fichiers", () => {
    const s = withLogs();
    expect(out(s, "cd logs; for f in *.log; do head -1 $f; done")).toBe("1\n3\n");
  });

  it("sortie redirigée ou dans un tube, erreurs dans l'ordre", () => {
    const s = makeSession();
    expect(out(s, "for x in b a c; do echo $x; done | grep -v a")).toBe("b\nc\n");
    s.execute("for x in 1 2; do echo $x; done > f");
    expect(out(s, "cat f")).toBe("1\n2\n");
    expect(s.execute("for f in mission.txt absent; do cat $f; echo; done").chunks).toEqual([
      { stream: "stdout", text: "Bienvenue\n" },
      { stream: "stderr", text: "cat: absent: No such file or directory" },
      { stream: "stdout", text: "\n" },
    ]);
  });

  it("imbrication, liste vide, code de sortie, variable gardée", () => {
    const s = makeSession();
    expect(out(s, "for a in 1 2; do for b in x y; do echo $a$b; done; done")).toBe("1x\n1y\n2x\n2y\n");
    expect(s.execute("for a in $VIDE; do echo jamais; done")).toMatchObject({ stdout: "", exitCode: 0 });
    expect(s.execute("for a in 1; do false; done").exitCode).toBe(1);
    expect(out(s, "for v in un deux; do :; done; echo $v")).toBe("deux\n");
  });

  it(`itérations bornées à ${MAX_LOOP_ITERATIONS} par ligne`, () => {
    const s = makeSession();
    expect(s.execute("for i in {1..5000}; do :; done")).toMatchObject({ exitCode: 1 });
    expect(s.execute("for i in {1..5000}; do :; done").stderr).toContain("(CyberLab)");
    const r = s.execute("for i in {1..100}; do for j in {1..100}; do :; done; done");
    expect(r).toMatchObject({ stderr: limitMessage("nombre d'itérations de boucle", MAX_LOOP_ITERATIONS), exitCode: 1 });
  });

  it("exit dans une boucle : la ligne s'arrête (la machine d'attaque reste ouverte)", () => {
    const s = makeSession();
    expect(s.execute("for i in 1 2; do echo $i; exit; done; echo jamais").stdout).toBe("1\nlogout\n(CyberLab) Tu es déjà sur ta machine.\n");
    expect(s.execute("for i in 1 2; do echo $i; exit; done | cat; echo suite").stdout).toBe("1\nsuite\n");
  });
});

describe("historique : !! et !n", () => {
  it("développe, affiche la ligne développée, l'enregistre dans l'historique", () => {
    const s = makeSession();
    s.execute("echo a");
    s.execute("echo b");
    expect(s.execute("!!")).toMatchObject({ stdout: "echo b\nb\n" });
    expect(s.execute("!1")).toMatchObject({ stdout: "echo a\na\n" });
    expect(s.execute("!-2 x")).toMatchObject({ stdout: "echo b x\nb x\n" });
    expect(s.execute("!ech")).toMatchObject({ stdout: "echo b x\nb x\n" });
    expect(s.history).toEqual(["echo a", "echo b", "echo b", "echo a", "echo b x", "echo b x"]);
    expect(s.execute("!99")).toMatchObject({ stderr: "bash: !99: event not found", exitCode: 1 });
    expect(s.history).toHaveLength(6);
  });

  it("expandHistory : guillemets simples, ! suivi d'une espace ou de =, \\!", () => {
    const h = ["ls -l notes"];
    expect(expandHistory("echo '!!' \"!!\" \\!! ! != a!", h)).toEqual({ ok: true, line: "echo '!!' \"ls -l notes\" \\!! ! != a!", changed: true });
    expect(expandHistory("[ ! -f x ]", h)).toEqual({ ok: true, line: "[ ! -f x ]", changed: false });
    expect(expandHistory("cat !$", h)).toEqual({ ok: true, line: "cat notes", changed: true });
    expect(expandHistory("!!:1", h)).toMatchObject({ ok: false });
  });
});
