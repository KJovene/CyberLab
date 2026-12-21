import { describe, expect, it } from "vitest";
import { expectQuick, PERF } from "../testing/timing";
import { makeSession } from "../testing/fixtures";
import { expandHistory, HISTORY_HINT } from "./expand";
import {
  limitMessage,
  limitText,
  MAX_ARITH_LINE_WORK,
  MAX_ARITH_WORK,
  MAX_BRACE_ITEMS,
  MAX_EXPANDED_CHARS,
  MAX_LOOP_ITERATIONS,
  MAX_PATTERN_STEPS,
  MAX_SUBSTITUTION_DEPTH,
  MAX_WORDS_PER_COMMAND,
} from "./limits";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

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
    expect(s.execute("echo ${Z:?absent}; echo suite")).toMatchObject({ stdout: "", stderr: "bash: Z: absent", exitCode: 1 });
  });

  it("formes ${…} non simulées ou invalides : message clair, commande non exécutée", () => {
    const s = makeSession();
    expect(s.execute("echo ${HOME/a/b}")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("echo ${HOME/a/b}").stderr).toContain("(CyberLab)");
    expect(s.execute("echo ${HOME:1:2}").stderr).toContain("(CyberLab)");
    expect(s.execute("echo ${a b}")).toMatchObject({ stderr: "bash: ${a b}: bad substitution", exitCode: 1 });
  });

  it("$RANDOM non simulé (déterminisme) ; $$ : numéro du processus du shell, le même dans un sous-shell", () => {
    const s = makeSession();
    expect(s.execute("echo $RANDOM")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("echo $RANDOM").stderr).toContain("(CyberLab)");
    expect(s.execute("echo $$").stdout).toBe("542\n");
    expect(s.execute("echo $(echo $$) | cat").stdout).toBe("542\n");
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
    // Borne : toute la ligne échoue, code 1.
    const r = s.execute(`echo avant; echo ${nest(MAX_SUBSTITUTION_DEPTH + 1)}; echo apres`);
    expect(r).toMatchObject({
      stdout: "avant\n",
      stderr: limitMessage("niveau d'imbrication des substitutions", MAX_SUBSTITUTION_DEPTH),
      exitCode: 1,
    });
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
    expect(out(s, "cd logs; echo *.log ?.txt [ab].* [!a].log; cd")).toBe("a.log b.log c.txt a.log b.log b.log\n");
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
    expect(s.execute("for i in 1 2; do echo $i; exit; done; echo jamais").stdout).toBe("1\n(CyberLab) Tu es déjà sur ta machine.\n");
    expect(s.execute("for i in 1 2; do echo $i; exit; done | cat; echo suite").stdout).toBe("1\nsuite\n");
  });
});

describe("historique : !! et !n", () => {
  it("développe, affiche la ligne développée, l'enregistre dans l'historique", () => {
    const s = makeSession();
    s.execute("echo a");
    s.execute("echo b");
    // La ligne développée est affichée avant sa sortie, sur la sortie d'erreur (comme bash).
    expect(s.execute("!!")).toMatchObject({ stdout: "b\n", stderr: "echo b", chunks: [{ stream: "stderr", text: "echo b" }, { stream: "stdout", text: "b\n" }] });
    expect(s.execute("!1")).toMatchObject({ stdout: "a\n", stderr: "echo a" });
    expect(s.execute("!-2 x")).toMatchObject({ stdout: "b x\n", stderr: "echo b x" });
    expect(s.execute("!ech")).toMatchObject({ stdout: "b x\n", stderr: "echo b x" });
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
    // Comme bash : `[!…]` (motif) et `${!…}` ne sont pas des références à l'historique.
    expect(expandHistory("ls [!a]*.log; echo ${!HO*}", h)).toEqual({ ok: true, line: "ls [!a]*.log; echo ${!HO*}", changed: false });
    expect(expandHistory("echo [!a", h)).toEqual({ ok: false, error: "bash: !a: event not found" });
  });

  // Relevé avec un vrai bash interactif : la ligne est refusée, jamais interprétée autrement.
  it.each(["&", ";", "|", ")", "<", ">"])("« ! » suivi de %s : événement introuvable, comme bash, avec un conseil", (c) => {
    for (const line of [`echo a!${c}b`, `echo "a!${c}b"`]) {
      const r = expandHistory(line, ["ls"]);
      expect(r).toMatchObject({ ok: false });
      expect((r as { error: string }).error.split("\n")).toEqual(["bash: !: event not found", HISTORY_HINT]);
    }
    expect(expandHistory(`echo 'a!${c}b'`, ["ls"])).toEqual({ ok: true, line: `echo 'a!${c}b'`, changed: false });
  });

  it("« ! » suivi d'un guillemet ou d'un accent grave : le texte cherché les comprend, comme bash", () => {
    expect(expandHistory("echo a!'b'", ["ls"])).toMatchObject({ ok: false, error: expect.stringContaining("bash: !'b': event not found") });
    expect(expandHistory("echo a!`b`", ["ls"])).toMatchObject({ ok: false, error: expect.stringContaining("bash: !`b`: event not found") });
    expect(expandHistory('echo a!"b"', ["ls"])).toMatchObject({ ok: false, error: expect.stringContaining('bash: !"b": event not found') });
  });

  it("« !: » est refusé, avec le conseil entre guillemets doubles", () => {
    expect(expandHistory('echo "Attention!: ok"', ["ls"])).toMatchObject({ ok: false, error: expect.stringMatching(/« !: ».*\n\(CyberLab\) hors apostrophes/) });
    expect(expandHistory("echo a!:b", ["ls"])).toMatchObject({ ok: false, error: expect.stringMatching(/« !: »[^\n]*$/) });
  });

  it("dans des guillemets doubles, un événement introuvable donne aussi le conseil ; hors guillemets, non", () => {
    expect(expandHistory('echo "Pixel!2024"', ["ls"])).toEqual({ ok: false, error: `bash: !2024: event not found\n${HISTORY_HINT}` });
    expect(expandHistory("echo Pixel!2024", ["ls"])).toEqual({ ok: false, error: "bash: !2024: event not found" });
  });
});

describe("erreurs de développement : le reste de la ligne est abandonné (bash interactif)", () => {
  it("${X:?}, substitution incorrecte, arithmétique", () => {
    const s = makeSession();
    expect(s.execute("echo $((1/0)) || echo secours")).toMatchObject({ stdout: "", exitCode: 1 });
    const r = s.execute("echo x; echo ${a b}; echo apres");
    expect(r).toMatchObject({ exitCode: 1, chunks: [{ stream: "stdout", text: "x\n" }, { stream: "stderr", text: "bash: ${a b}: bad substitution" }] });
    s.execute("echo ${Z:?vide}");
    expect(out(s, "echo $?")).toBe("1\n");
  });

  it("dans un sous-shell (substitution, maillon d'un tube), seul le sous-shell s'arrête", () => {
    const s = makeSession();
    expect(s.execute("echo a$(echo ${Z:?x}; echo jamais)b")).toMatchObject({ stdout: "ab\n", stderr: "bash: Z: x", exitCode: 0 });
    expect(s.execute("echo ${Z:?y} | cat; echo apres")).toMatchObject({ stdout: "apres\n", stderr: "bash: Z: y" });
  });
});

describe("affectations", () => {
  it("de gauche à droite, seules ou devant une commande", () => {
    const s = makeSession();
    expect(out(s, "X=old; X=1 Y=$X; echo $Y")).toBe("1\n");
    expect(out(s, "X=old; X=2 Y=$X env | grep ^Y=; echo $X")).toBe("Y=2\nold\n");
  });
});

describe("motifs triés dossier par dossier", () => {
  it("a/x avant a-b/x (bash), pas l'ordre des chemins complets", () => {
    const s = makeSession();
    const vfs = s.currentHost.vfs;
    for (const d of ["a-b", "a"]) {
      vfs.mkdirp(`/home/recrue/t/${d}`);
      vfs.write(`/home/recrue/t/${d}/x`, "");
    }
    expect(out(s, "echo t/*/x")).toBe("t/a/x t/a-b/x\n");
  });
});

describe("bornes de taille et de temps du développement", () => {
  const huge = (s: ReturnType<typeof makeSession>) => s.execute("X=$(printf '%01000000d' 0)");
  const fast = (s: ReturnType<typeof makeSession>, line: string) => {
    const t = performance.now();
    const r = s.execute(line);
    expectQuick(performance.now() - t, 1000, line.slice(0, 80));
    return r;
  };
  const LIMIT = limitMessage("nombre de caractères produits par le développement d'une commande", MAX_EXPANDED_CHARS);

  it("une variable de 1 Mio répétée : borne de caractères, vite", () => {
    const s = makeSession();
    huge(s);
    expect(s.env.get("X")).toHaveLength(1_000_000);
    expect(fast(s, "echo {1..100}$X > /dev/null")).toMatchObject({ stderr: LIMIT, exitCode: 1 });
    expect(fast(s, "echo $X $X > /dev/null")).toMatchObject({ stderr: LIMIT, exitCode: 1 });
    expect(fast(s, "echo $X > f; echo ok")).toMatchObject({ stdout: "ok\n", exitCode: 0 });
  });

  it("une variable qui double : bornée à MAX_EXPANDED_CHARS, vite", () => {
    const s = makeSession();
    expect(fast(s, "X=a; for i in {1..30}; do X=$X$X; done")).toMatchObject({ stderr: LIMIT, exitCode: 1 });
    expect(s.env.get("X")!.length).toBeLessThanOrEqual(MAX_EXPANDED_CHARS);
  });

  it("${X##*z}, ${X%.*} : linéaires ; motif quelconque borné", () => {
    const s = makeSession();
    s.execute("X=$(printf '%04096d' 0)");
    expect(fast(s, "echo {1..40}${X##*z} > /dev/null").exitCode).toBe(0);
    huge(s);
    expect(fast(s, "Y=${X%%0*}; echo [$Y]").stdout).toBe("[]\n");
    expect(fast(s, "echo ${X##*[z]}")).toMatchObject({ exitCode: 1 });
    expect(s.execute("echo ${X##*[z]}").stderr).toContain("(CyberLab)");
    s.execute("X=$(printf '%02000d' 0)");
    expect(fast(s, "echo {1..2}${X##*[z]} > /dev/null").exitCode).toBe(0);
  });

  it("motif quelconque long : étapes de comparaison bornées par commande, vite", () => {
    const s = makeSession();
    s.execute("A=a; for i in {1..11}; do A=$A$A; done; X=$A$A; P=\"*${A}[b]\"");
    expect(s.env.get("P")).toHaveLength(2052);
    const r = fast(s, "echo ${X##$P}");
    expect(r).toMatchObject({
      stdout: "",
      stderr: limitMessage("nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne", MAX_PATTERN_STEPS),
      exitCode: 1,
    });
    // Motif de 1 Mio sans joker : forme simple (linéaire), aucun objet par caractère.
    s.execute("X=$(printf '%01000000d' 0)");
    expect(fast(s, "Y=${X##$X}; echo [$Y]").stdout).toBe("[]\n");
  });

  it("étapes de comparaison comptées pour toute la ligne : une boucle de motifs juste sous la borne s'arrête vite", () => {
    const s = makeSession();
    s.execute("Y=$(printf '%02000d' 0)");
    const t = performance.now();
    const r = s.execute("for i in {1..1000}; do : ${Y##*[z]}; done; echo jamais");
    expectQuick(performance.now() - t, 1000);
    expect(r).toMatchObject({
      stdout: "",
      stderr: limitMessage("nombre d'étapes de comparaison des motifs ${…#…} et ${…%…} d'une ligne", MAX_PATTERN_STEPS),
      exitCode: 1,
    });
  });

  it("découpage en très nombreux mots : arrêt dès la borne de mots", () => {
    const s = makeSession();
    s.execute("Y='a '; for i in {1..19}; do Y=$Y$Y; done");
    expect(fast(s, "echo $Y > /dev/null")).toMatchObject({ stderr: limitMessage("nombre de mots d'une commande", MAX_WORDS_PER_COMMAND), exitCode: 1 });
    expect(fast(s, "Z=$(printf '%0524288d' 0); IFS=0; echo $Z > /dev/null")).toMatchObject({ exitCode: 1 });
  });

  it("rejeu serveur : chaque ligne finit bien avant le budget de 3 s", async () => {
    const { MissionRun } = await import("../game/missionRun");
    const { makeTestWorld } = await import("../testing/fixtures");
    const def = {
      id: "fake", order: 1, title: "t", thematique: "decouverte", niveau: 1, format: "scenario", etiquettes: ["reconnaissance"], xp: 10, summary: "s", briefing: "b", scope: [],
      objectives: [{ id: "f", label: "f", isDone: () => false, hints: ["a", "b", "c"] }],
      flag: "X", paths: [], debrief: "d", createWorld: (clock: () => Date) => makeTestWorld(clock),
    } as unknown as Parameters<typeof MissionRun.restore>[0];
    for (const lines of [
      ["X=$(printf '%01000000d' 0)", "echo {1..100}$X > /dev/null"],
      ["X=$(printf '%04096d' 0)", "echo {1..40}${X##*z} > /dev/null"],
      ["X=a", "for i in {1..30}; do X=$X$X; done"],
      ["printf '%0100000000d' 1 > /dev/null"],
    ]) {
      // Budget de 3 s en temps réel : vérifié dans le projet perf seulement (sur une machine chargée, il
      // pourrait expirer) ; ici, chaque ligne est refusée par ses bornes et le rejeu aboutit.
      const deadline = Date.now() + 3000;
      const t = performance.now();
      const run = MissionRun.restore(def, lines.map((line) => ({ type: "cmd" as const, line })), { ...AT, ...(PERF ? { shouldStop: () => Date.now() > deadline } : {}) });
      expect(run.actions()).toHaveLength(lines.length);
      expectQuick(performance.now() - t, 1500, lines.join("; "));
    }
  });
});

describe("$((…)) : longueur et imbrication bornées (pas d'erreur interne)", () => {
  it("parenthèses imbriquées, longue chaîne d'opérations", () => {
    const s = makeSession();
    s.execute("P='('; for i in {1..14}; do P=$P$P; done");
    expect(s.execute("echo $((P))")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("echo $((P))").stderr).toContain("(CyberLab)");
    expect(s.execute(`echo $((${"(".repeat(100)}1${")".repeat(100)}))`).stderr).toContain("(CyberLab)");
    s.execute("X='1+'; for i in {1..17}; do X=$X$X; done; X=${X}0");
    expect(s.execute("echo $((X))").stderr).toContain("(CyberLab)");
    expect(out(s, `echo $((${"1+".repeat(1000)}1))`)).toBe("1001\n");
    expect(out(s, `echo $((${"(".repeat(30)}2${")".repeat(30)} ** 3))`)).toBe("8\n");
  });

  it("éventail de variables (C=B+B+…, B=A+A+…) : travail borné, < 100 ms, toute la ligne s'arrête", () => {
    const s = makeSession();
    s.execute("A=1; B=A; for i in {1..10}; do B=$B+$B; done; C=B; for i in {1..10}; do C=$C+$C; done");
    expect(out(s, "echo $((B))")).toBe("1024\n");
    const t = performance.now();
    const r = s.execute("echo $((C+C+C+C+C+C+C+C)) $((C+C+C+C+C+C+C+C)) $((C+C+C+C+C+C+C+C)); echo jamais");
    expectQuick(performance.now() - t, 100);
    expect(r).toMatchObject({
      stdout: "",
      stderr: `bash: ${limitText("travail d'évaluation d'une expression $((…)) (caractères analysés, variables comprises)", MAX_ARITH_WORK)}`,
      exitCode: 1,
    });
  });

  it("valeur de variable énorme (espaces) dans $((…)) : refusée avant d'être parcourue, < 100 ms", () => {
    const s = makeSession();
    s.execute("W=$(printf '%1000000s' 1)");
    const t = performance.now();
    const r = s.execute("for i in {1..50}; do : $((W+W+W+W)); done; echo jamais");
    expectQuick(performance.now() - t, 100);
    expect(r).toMatchObject({ stdout: "", stderr: `bash: ${limitText("nombre de caractères d'une expression $((…))", 4096)}`, exitCode: 1 });
    expect(out(s, "V='   7   '; echo $((V*2))")).toBe("14\n");
  });

  it("travail arithmétique d'une ligne borné, compteurs usuels intacts", () => {
    const s = makeSession();
    expect(out(s, "n=0; for i in {1..1000}; do n=$((n + i * 2 % 7)); done; echo $n")).toBe(`${Array.from({ length: 1000 }, (_, k) => ((k + 1) * 2) % 7).reduce((a, b) => a + b, 0)}\n`);
    s.execute("A=1; B=A; for i in {1..10}; do B=$B+$B; done");
    const r = s.execute("for i in {1..1000}; do : $((B+B+B+B+B+B+B+B+B+B)); done");
    expect(r).toMatchObject({ stderr: `bash: ${limitText("travail d'évaluation des expressions $((…)) d'une ligne", MAX_ARITH_LINE_WORK)}`, exitCode: 1 });
  });
});
