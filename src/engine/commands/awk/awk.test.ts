import { describe, expect, it } from "vitest";
import { expectQuick } from "../../testing/timing";
import { ReplayBudgetError } from "../../shell/budget";
import type { ShellSession } from "../../shell/session";
import { makeAccountsSession, makeSession } from "../../testing/fixtures";
import { tokenize } from "./lexer";
import { MAX_DEPTH, parseProgram } from "./parser";

const H = "/home/recrue";

function put(s: ShellSession, path: string, content: string) {
  const abs = path.startsWith("/") ? path : `${H}/${path}`;
  s.world.attacker.vfs.mkdirp(abs.slice(0, abs.lastIndexOf("/")) || "/");
  s.world.attacker.vfs.write(abs, content);
}

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

/** Exécute une ligne ; sa durée n'est bornée que dans le projet perf (`expectQuick`) : ici, ses bornes et sa sortie. */
function fast(s: ShellSession, line: string, ms = 1000) {
  const t = performance.now();
  const r = s.execute(line);
  expectQuick(performance.now() - t, ms, line.slice(0, 80));
  return r;
}

const ACCESS = ["10.0.0.1 - GET /", "10.0.0.2 - GET /a", "10.0.0.1 - POST /login", "10.0.0.3 - GET /", "10.0.0.1 - GET /b", "10.0.0.2 - GET /c", ""].join("\n");

describe("awk : exemples du brief", () => {
  const s = makeSession();
  put(s, "access.log", ACCESS);

  it("awk -F: '$3>=1000 {print $1}' /etc/passwd", () => {
    expect(s.execute("awk -F: '$3>=1000 {print $1}' /etc/passwd")).toMatchObject({ stdout: "nobody\nrecrue\n", stderr: "", exitCode: 0 });
    expect(s.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.2", path: "/etc/passwd" });
  });

  it("compter par IP : tableau associatif, for (k in t), puis sort -rn | head -3", () => {
    expect(out(s, "awk '{c[$1]++} END {for (ip in c) print c[ip], ip}' access.log | sort -rn | head -3")).toBe("3 10.0.0.1\n2 10.0.0.2\n1 10.0.0.3\n");
  });

  it("NR%2==0 (motif seul : la ligne est affichée)", () => {
    expect(out(s, "seq 6 | awk 'NR%2==0'")).toBe("2\n4\n6\n");
  });

  it("printf avec largeur, précision, alignement à gauche, *", () => {
    expect(out(s, `awk 'NR<=2 {printf "%-10s|%5d|%05.1f|%*s|\\n", $1, NR, NR/3, 4, "x"}' access.log`)).toBe("10.0.0.1  |    1|000.3|   x|\n10.0.0.2  |    2|000.7|   x|\n");
  });

  it("programme qui boucle à l'infini : message de borne, vite", () => {
    const r = fast(s, "awk 'BEGIN { while (1) x++ }'");
    expect(r).toMatchObject({ stdout: "", stderr: "awk: (CyberLab) arrêt : plus de 1000000 instructions exécutées (boucle sans fin ?)", exitCode: 2 });
    expect(fast(s, "echo a | awk '{ for (;;) ; }'").stderr).toContain("plus de 1000000 instructions");
    expect(fast(s, "echo a | awk '{ do { n++ } while (1) }'").stderr).toContain("plus de 1000000 instructions");
  });
});

describe("awk : langage", () => {
  const s = makeSession();
  it("nombres, chaînes, conversions, comparaisons (nombre ou texte selon les opérandes)", () => {
    expect(out(s, "awk 'BEGIN { print 1/3, 2^10, 2**3, 10%3, -7%3, 1e6, 0.1+0.2, 100000000000000000000, -2^2, 2^3^2 }'")).toBe(
      "0.333333 1024 8 1 -1 1000000 0.3 100000000000000000000 -4 512\n",
    );
    expect(out(s, "echo '3 4 10 9' | awk '{ print $1 * $2, $1 $2, ($1 < $2), ($3 < $4), (\"10\" < \"9\"), ($3 < \"9\") }'")).toBe("12 34 1 0 1 1\n");
    expect(out(s, "awk 'BEGIN { x = \"3x\"; print x + 1, \" 12 \" + 0, \"abc\" + 0, !0, !\"\", !\"a\", !x }'")).toBe("4 12 0 1 1 0 0\n");
    expect(out(s, "awk 'BEGIN { CONVFMT = \"%.2f\"; a = 3.14159; b = a \"\"; OFMT = \"%.1f\"; print b, a, 10 }'")).toBe("3.14 3.1 10\n");
    expect(out(s, "awk 'BEGIN { i = 5; print i++ + ++i, i; i += 2; i -= 1; i *= 3; i /= 2; i %= 5; i ^= 2; print i }'")).toBe("12 7\n4\n");
  });

  it("champs : $0, $NF, NF modifiable, $n au-delà de NF, OFS, -F caractère, regex, tabulation, vide", () => {
    expect(out(s, "echo 'a b c' | awk '{ $2 = \"X\"; print; print NF; NF = 2; print; $5 = \"e\"; print; print $NF }'")).toBe("a X c\n3\na X\na X   e\ne\n");
    expect(out(s, "echo '  a   b  ' | awk '{ print NF, $1, $2; $1 = $1; print \"[\" $0 \"]\" }'")).toBe("2 a b\n[a b]\n");
    expect(out(s, "echo 'a,b,,c' | awk -F, '{ print NF, $3, $4 }'")).toBe("4  c\n");
    expect(out(s, "echo 'a1b22c' | awk -F'[0-9]+' '{ print $1 $2 $3, NF }'")).toBe("abc 3\n");
    expect(out(s, "printf 'a\\tb c\\n' | awk -F'\\t' '{ print $2 }'")).toBe("b c\n");
    expect(out(s, "printf 'a\\tb c\\n' | awk -Ft '{ print $2 }'")).toBe("b c\n");
    expect(out(s, "echo abc | awk -F '' '{ print NF, $2 }'")).toBe("3 b\n");
    expect(out(s, "echo 'a b' | awk -v OFS=- '{ $1 = $1; print }'")).toBe("a-b\n");
    expect(out(s, "echo 'a b' | awk 'BEGIN { FS = \"b\" } { print $1 }'")).toBe("a \n");
    expect(s.execute("echo a | awk '{ print $(-1) }'")).toMatchObject({ stderr: "awk: cmd. line:1: (FILENAME=- FNR=1) fatal: attempt to access field -1", exitCode: 2 });
  });

  it("motifs : regex, expressions, BEGIN/END, plages, ~ et !~, next, exit", () => {
    expect(out(s, "seq 5 | awk '/2/,/4/'")).toBe("2\n3\n4\n");
    expect(out(s, "seq 3 | awk 'END { print NR, $0 }'")).toBe("3 3\n");
    expect(out(s, "seq 3 | awk 'NR==2 { next } { print }'")).toBe("1\n3\n");
    expect(out(s, "printf 'root x\\nbob y\\n' | awk '$1 ~ /^r/ { print $2 } $1 !~ \"^r\" { print \"-\" $1 }'")).toBe("x\n-bob\n");
    expect(s.execute("awk 'BEGIN { exit 3 } END { print \"end\" }'")).toMatchObject({ stdout: "end\n", exitCode: 3 });
    expect(s.execute("seq 5 | awk '{ print } NR == 2 { exit } END { print \"fin\" }'")).toMatchObject({ stdout: "1\n2\nfin\n", exitCode: 0 });
    expect(out(s, "awk 'BEGIN { print \"seul\" }' /fichier/absent")).toBe("seul\n");
  });

  it("instructions : if/else, while, do, for, for-in, break, continue, delete, in, tableaux à plusieurs indices", () => {
    expect(out(s, "awk 'BEGIN { for (i = 1; i <= 5; i++) { if (i == 2) continue; if (i == 4) break; s = s i } print s }'")).toBe("13\n");
    expect(out(s, "awk 'BEGIN { while (i < 3) i++; print i; do j++; while (j < 0); print j }'")).toBe("3\n1\n");
    expect(out(s, "awk 'BEGIN { if (0) print \"a\"; else if (1) print \"b\"; else print \"c\" }'")).toBe("b\n");
    expect(out(s, "awk 'BEGIN { a[\"x\"]; delete a[\"x\"]; print length(a); a[1]; a[2]; print (1 in a), (3 in a); delete a; print length(a) }'")).toBe("0\n1 0\n0\n");
    expect(out(s, "awk 'BEGIN { x[\"a\",\"b\"] = 1; for (k in x) { split(k, p, SUBSEP); print p[1], p[2] } if ((\"a\",\"b\") in x) print \"oui\" }'")).toBe("a b\noui\n");
    expect(out(s, "echo 'a b c' | awk '{ for (i = NF; i > 0; i--) printf \"%s%s\", $i, (i > 1 ? OFS : ORS) }'")).toBe("c b a\n");
  });

  it("fonctions : length, substr, index, split, tolower, toupper, sprintf, sub, gsub, match, int", () => {
    expect(out(s, "awk 'BEGIN { s = \"hello world\"; print length(s), substr(s, 1, 5), substr(s, 7), index(s, \"wor\"), index(s, \"\"), toupper(s), tolower(\"ABC\") }'")).toBe(
      "11 hello world 7 0 HELLO WORLD abc\n",
    );
    expect(out(s, "awk 'BEGIN { print substr(\"hello\", 0, 2), substr(\"hello\", -1), substr(\"hello\", 2, 100), substr(\"hello\", 1.5, 2.3) \"|\" }'")).toBe("h hello ello el|\n");
    expect(out(s, "awk 'BEGIN { n = split(\"a:b:c\", t, \":\"); print n, t[1], t[3]; n = split(\"  a  b \", w); print n, w[1] w[2]; print split(\"a1b2c\", u, /[0-9]/), u[3] }'")).toBe("3 a c\n2 ab\n3 c\n");
    expect(out(s, "awk 'BEGIN { s = \"aaa\"; n = gsub(/a/, \"[&]\", s); print n, s; t = \"foo\"; sub(/o+/, \"0\\\\&\", t); print t }'")).toBe("3 [a][a][a]\nf0&\n");
    expect(out(s, "echo abc | awk '{ gsub(/b*/, \"x\"); print }'")).toBe("xaxcx\n");
    expect(out(s, "echo 'a.b.c' | awk '{ gsub(\".\", \"-\"); print; $0 = \"a.b\"; gsub(/\\./, \"-\"); print }'")).toBe("-----\na-b\n");
    expect(out(s, "awk 'BEGIN { if (match(\"foobar\", /ob+/)) print RSTART, RLENGTH; print match(\"x\", /y/), RSTART, RLENGTH }'")).toBe("3 2\n0 0 -1\n");
    expect(out(s, "awk 'BEGIN { print int(3.9), int(-3.9), sprintf(\"%x|%o|%c|%c|%e|%g|%G\", 255, 8, 65, \"hello\", 12345.678, 0.0001, 1e-10) }'")).toBe(
      "3 -3 ff|10|A|h|1.234568e+04|0.0001|1E-10\n",
    );
    expect(out(s, "echo hello | awk '{ print length, length() }'")).toBe("5 5\n");
  });

  it("-v, affectations en opérande, ENVIRON, ARGV, FILENAME, FNR, RS vide (paragraphes) ou d'un caractère", () => {
    put(s, "f1", "a\nb\n");
    put(s, "f2", "c\n");
    expect(out(s, "awk -v x=1 '{ print x, FILENAME, FNR, NR }' f1 x=2 f2")).toBe("1 f1 1 1\n1 f1 2 2\n2 f2 1 3\n");
    expect(out(s, "awk 'BEGIN { print ENVIRON[\"HOME\"], ARGC, ARGV[1] }' f1")).toBe("/home/recrue 2 f1\n");
    expect(out(s, "printf 'a b\\n\\nc d\\ne f\\n\\n\\ng\\n' | awk 'BEGIN { RS = \"\" } { print NR \": \" $1 \"/\" NF }'")).toBe("1: a/2\n2: c/4\n3: g/1\n");
    expect(out(s, "printf 'a;b;c' | awk -v RS=';' '{ print NR, $0 }'")).toBe("1 a\n2 b\n3 c\n");
    expect(out(s, "awk -v 's=a\\tb' 'BEGIN { print s }'")).toBe("a\tb\n");
  });

  it("-f programme lu dans le VFS (droits du shell)", () => {
    const a = makeAccountsSession();
    put(a, "prog.awk", "{ print \"> \" $0 }\n");
    expect(out(a, "echo x | awk -f prog.awk")).toBe("> x\n");
    expect(a.execute("awk -f /srv/partage/secret.txt")).toMatchObject({ stderr: "awk: fatal: can't open source file `/srv/partage/secret.txt' for reading: Permission denied", exitCode: 2 });
  });
});

describe("awk : erreurs et formes non simulées", () => {
  const s = makeSession();
  it("syntaxe, division par zéro, fichiers", () => {
    expect(s.execute("echo x | awk '{ print $1'")).toMatchObject({ stderr: "awk: cmd. line:1: { print $1\nawk: cmd. line:1:           ^ syntax error", exitCode: 1 });
    expect(s.execute("echo x | awk '{ print 1/0 }'")).toMatchObject({ stderr: "awk: cmd. line:1: (FILENAME=- FNR=1) fatal: division by zero attempted", exitCode: 2 });
    expect(s.execute("awk '{ print }' absent")).toMatchObject({ stderr: "awk: fatal: cannot open file `absent' for reading: No such file or directory", exitCode: 2 });
    expect(s.execute("awk '{ print }' /etc mission.txt")).toMatchObject({ stdout: "Bienvenue\n", stderr: "awk: warning: command line argument `/etc' is a directory: skipped", exitCode: 0 });
    expect(s.execute("awk 'BEGIN{printf \"%s\"}'")).toMatchObject({ stderr: "awk: cmd. line:1: fatal: not enough arguments to satisfy format string", exitCode: 2 });
    expect(s.execute("echo x | awk '{ print f(1) }'")).toMatchObject({ stderr: "awk: cmd. line:1: fatal: function `f' not defined", exitCode: 2 });
    expect(s.execute("awk 'BEGIN { a[1] = 1; print a }'").stderr).toBe("awk: cmd. line:1: fatal: attempt to use array `a' in a scalar context");
    expect(s.execute("awk 'BEGIN { x = 1; x[1] = 2 }'").stderr).toBe("awk: cmd. line:1: fatal: attempt to use scalar `x' as an array");
    expect(s.execute("awk 'BEGIN { next }'").stderr).toBe("awk: cmd. line:1: fatal: `next' used in BEGIN action");
    expect(s.execute("awk").stderr).toMatch(/^Usage: awk/);
    expect(s.execute("awk -W version 1").stderr).toBe("awk: option '-W' non simulée dans CyberLab. Tape « man awk » pour les options disponibles.");
  });

  it("system(), getline, redirections, fonctions définies : refusés, rien n'est exécuté ni écrit", () => {
    for (const [prog, msg] of [
      ['{ system("rm -rf /tmp") }', "system() n'est pas simulé"],
      ['BEGIN { "id" | getline x }', "getline n'est pas simulé"],
      ["{ getline; print }", "getline n'est pas simulé"],
      ['{ print > "/tmp/out" }', "la redirection de print"],
      ['{ printf "x" >> "/tmp/out" }', "la redirection de printf"],
      ['{ print | "sh" }', "la redirection de print"],
      ["function f(a) { return a } { print f(1) }", "les fonctions définies (function) ne sont pas simulées"],
      ["BEGIN { srand(); print rand() }", "la fonction srand() n'est pas simulée"],
      ['{ close("x") }', "close() n'est pas simulé"],
    ]) {
      const r = s.execute(`echo x | awk '${prog}'`);
      expect(r.stderr, prog).toContain(`awk: (CyberLab) ${msg}`);
      expect(r.exitCode, prog).toBe(2);
      expect(r.stdout, prog).toBe("");
    }
    expect(s.execute("ls /tmp").stdout).toBe("");
    expect(s.events.all().filter((e) => e.type === "command_run").map((e) => (e as { name: string }).name)).not.toContain("rm");
    expect(s.execute("awk -v RS=ab '{ print }' mission.txt").stderr).toBe("awk: (CyberLab) RS de plusieurs caractères (expression régulière) n'est pas simulé.");
  });

  it("lexer et parseur : division ou expression régulière, profondeur bornée", () => {
    expect(tokenize("a / b / c").map((t) => t.kind)).toEqual(["name", "op", "name", "op", "name", "eof"]);
    expect(tokenize("/a\\/b/").map((t) => [t.kind, t.value])).toEqual([["ere", "a/b"], ["eof", ""]]);
    expect(tokenize('"a\\tb"')[0].value).toBe("a\tb");
    const deep = `BEGIN { x = ${"(".repeat(MAX_DEPTH + 5)}1${")".repeat(MAX_DEPTH + 5)} }`;
    expect(() => parseProgram(deep)).toThrow(/trop imbriqué/);
    expect(() => parseProgram(`BEGIN { x = ${Array(5000).fill("1").join(" + ")} }`)).toThrow(/trop imbriqué/);
    expect(() => parseProgram(`BEGIN { x = ${"-".repeat(5000)}1 }`)).toThrow(/trop imbriqué/);
    expect(s.execute(`awk 'BEGIN { x = ${"!".repeat(3000)}1 }'`)).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("trop imbriqué") });
  });
});

describe("awk : coûts bornés (arguments, sortie, mémoire)", () => {
  const s = makeSession();
  it("chaînes qui doublent, printf/sprintf de grande largeur, précision", () => {
    expect(fast(s, "awk 'BEGIN { s = \"x\"; while (1) s = s s }'").stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(fast(s, "awk 'BEGIN { printf \"%*d\\n\", 100000000, 1 }'").stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(fast(s, "awk 'BEGIN { x = sprintf(\"%2000000s\", \"a\") }'").stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(fast(s, "awk 'BEGIN { x = sprintf(\"%.2000000f\", 1) }'").stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(fast(s, "awk 'BEGIN { x = sprintf(\"%.900000d\", 1); print length(x) }'").stdout).toBe("900000\n");
    // Beaucoup de grandes chaînes : le texte produit est compté.
    expect(fast(s, "awk 'BEGIN { x = sprintf(\"%900000s\", \"a\"); while (1) y = x \"b\" }'").stderr).toContain("plus de 1000000 instructions");
    expect(fast(s, "awk 'BEGIN { x = sprintf(\"%600000s\", \"a\"); print x, x, x, x }'").stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
  });

  it("tableaux : millions de clés, split géant, champs lointains, NF immense", () => {
    expect(fast(s, "awk 'BEGIN { for (i = 0; i < 10000000; i++) a[i] = i }'").stderr).toBe("awk: (CyberLab) tableaux limités à 100000 éléments");
    expect(fast(s, "awk 'BEGIN { s = sprintf(\"%900000s\", \"\"); n = split(s, t, \"\") }'").stderr).toMatch(/plus de 1000000 instructions|tableaux limités/);
    expect(fast(s, "echo a | awk '{ $100000000 = 1 }'").stderr).toContain("plus de 1000000 instructions");
    expect(fast(s, "echo a | awk '{ NF = 1e9 }'").stderr).toContain("plus de 1000000 instructions");
    expect(fast(s, "echo a | awk '{ print $1000000000 \"|\" }'").stdout).toBe("|\n");
  });

  it("long texte numérique relu en boucle : le parcours est compté", () => {
    const r = fast(s, "printf '%0900000d\\n' 0 | awk '{ while (1) x = $0 + 1 }'");
    expect(r.stderr).toContain("plus de 1000000 instructions");
  });

  it("gsub sur une longue ligne pleine de correspondances, expressions coûteuses", () => {
    s.execute("printf '%0250000d\\n' 0 > z");
    expect(fast(s, "awk '{ print gsub(/0/, \"ab\"), length($0) }' z").stdout).toBe("250000 500000\n");
    expect(fast(s, "awk '{ gsub(/0/, \"abcdefgh\") }' z").stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(fast(s, "awk '{ gsub(/(0*1)*/, \"x\") }' z").stderr).toBe("awk: (CyberLab) motif trop coûteux pour une ligne aussi longue");
    // Expressions dynamiques toutes différentes : chaque compilation est comptée.
    expect(fast(s, "seq 100000 | awk '$0 ~ (\"^\" NR \"$\") { n++ } END { print n }'").stderr).toContain("plus de 1000000 instructions");
  });

  it("le travail compté de awk dépense celui de la ligne : une boucle de awk s'arrête", () => {
    const r = fast(s, "for i in $(seq 1 100); do awk 'BEGIN { while (i < 900000) i++ }'; done", 3000);
    expect(r.stderr).toContain("awk: (CyberLab) arrêt : trop de texte traité sur cette ligne");
  });

  it("une grosse entrée réaliste reste loin des bornes", () => {
    const lines: string[] = [];
    let size = 0;
    for (let i = 0; size < 200 * 1024; i++) {
      lines.push(`10.0.${i % 50}.${i % 7} - - [10/Dec/2026] "GET /p${i % 13} HTTP/1.1" ${i % 3 === 0 ? 404 : 200} ${i}`);
      size += lines[lines.length - 1].length + 1;
    }
    put(s, "big.log", lines.join("\n") + "\n");
    const r = fast(s, "awk '$9 == 404 { c[$1]++; bytes += $10 } END { for (ip in c) print c[ip], ip; print bytes }' big.log | sort -rn | head -2");
    expect(r.stderr).toBe("");
    expect(r.stdout.split("\n")[0]).toMatch(/^\d+ 10\.0\.\d+\.\d+$/);
  });

  it("shouldStop interrompt awk (rejeu)", () => {
    let stop = false;
    const t = makeSession(undefined, { shouldStop: () => stop });
    stop = true;
    expect(() => t.execute("awk 'BEGIN { while (1) x++ }'")).toThrow(ReplayBudgetError);
  });
});
