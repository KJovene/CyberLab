import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import { makeSession, makeTestWorld } from "../testing/fixtures";
import { createDefaultRegistry } from "./registry";

const out = (s: ReturnType<typeof makeSession>, line: string) => s.execute(line).stdout;

describe("cd", () => {
  it("cd - revient au dossier précédent et l'affiche ; PWD et OLDPWD suivent", () => {
    const s = makeSession();
    expect(s.execute("cd -")).toMatchObject({ stderr: "bash: cd: OLDPWD not set", exitCode: 1 });
    expect(out(s, "cd /tmp; cd -")).toBe("/home/recrue\n");
    expect(s.cwd).toBe("/home/recrue");
    expect(out(s, "echo $PWD $OLDPWD")).toBe("/home/recrue /tmp\n");
    expect(out(s, "cd -; pwd")).toBe("/tmp\n/tmp\n");
  });

  it("cd sans argument : $HOME ; HOME vide ou absent", () => {
    const s = makeSession();
    expect(out(s, "cd /tmp; cd; pwd")).toBe("/home/recrue\n");
    expect(s.execute("unset HOME; cd")).toMatchObject({ stderr: "bash: cd: HOME not set", exitCode: 1 });
  });

  it("erreurs", () => {
    const s = makeSession();
    expect(s.execute("cd /nope")).toMatchObject({ stderr: "bash: cd: /nope: No such file or directory", exitCode: 1 });
    expect(s.execute("cd mission.txt")).toMatchObject({ stderr: "bash: cd: mission.txt: Not a directory", exitCode: 1 });
    expect(s.execute("cd a b")).toMatchObject({ stderr: "bash: cd: too many arguments", exitCode: 1 });
  });
});

describe("export, unset, env, set", () => {
  it("export : visible par env ; une variable simple ne l'est pas", () => {
    const s = makeSession();
    expect(out(s, "export A=b; env | grep A=")).toBe("A=b\n");
    expect(out(s, "X=1; env | grep X=")).toBe("");
    expect(out(s, "export X; env | grep X=")).toBe("X=1\n");
  });

  it("env initial", () => {
    expect(out(makeSession(), "env")).toBe(
      [
        "HOME=/home/recrue",
        "USER=recrue",
        "LOGNAME=recrue",
        "PWD=/home/recrue",
        "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "SHELL=/bin/bash",
        "HOSTNAME=kali",
        "TERM=xterm-256color",
        "LANG=C.UTF-8",
        "",
      ].join("\n"),
    );
  });

  it("affectation devant une commande : seulement pour elle", () => {
    const s = makeSession();
    expect(out(s, "A=1 env | grep A=")).toBe("A=1\n");
    expect(out(s, "echo [$A]")).toBe("[]\n");
  });

  it("export sans argument : declare -x, triés", () => {
    const s = makeSession();
    const lines = out(s, 'export Z="a\\"b"; export').split("\n");
    expect(lines).toContain('declare -x Z="a\\"b"');
    expect(lines).toContain("declare -x OLDPWD");
    expect(lines).toContain('declare -x HOME="/home/recrue"');
    expect([...lines].filter(Boolean)).toEqual([...lines].filter(Boolean).sort());
  });

  it("unset, noms invalides", () => {
    const s = makeSession();
    expect(out(s, "A=1; unset A; echo [$A]")).toBe("[]\n");
    expect(s.execute("export 1a=b")).toMatchObject({ stderr: "bash: export: `1a=b': not a valid identifier", exitCode: 1 });
    expect(s.execute("unset 1a")).toMatchObject({ stderr: "bash: unset: `1a': not a valid identifier", exitCode: 1 });
  });

  it("set et env avec commande : non simulés", () => {
    const s = makeSession();
    expect(s.execute("set").stderr).toContain("(CyberLab)");
    expect(s.execute("set").exitCode).toBe(2);
    expect(s.execute("env A=1 ls").stderr).toContain("(CyberLab)");
  });
});

describe("test et [", () => {
  it("fichiers", () => {
    const s = makeSession();
    s.currentHost.vfs.write("/etc/passwd", "root:x:0:0:root:/root:/bin/bash\n");
    expect(out(s, "[ -f /etc/passwd ] && echo oui")).toBe("oui\n");
    expect(s.execute("[ -f /etc ]").exitCode).toBe(1);
    expect(s.execute("[ -d /etc ]").exitCode).toBe(0);
    expect(s.execute("[ -e /nope ]").exitCode).toBe(1);
    expect(s.execute("[ ! -e /nope ]").exitCode).toBe(0);
    expect(s.execute("test -s mission.txt").exitCode).toBe(0);
    expect(s.execute("test -s /dev/null").exitCode).toBe(1);
  });

  it("entiers, chaînes, -a / -o, parenthèses", () => {
    const s = makeSession();
    expect(s.execute("test 3 -gt 2").exitCode).toBe(0);
    expect(s.execute("test 2 -gt 3").exitCode).toBe(1);
    expect(s.execute("[ 2 -le 2 -a 1 -eq 1 ]").exitCode).toBe(0);
    expect(s.execute("[ 1 -eq 2 -o a = a ]").exitCode).toBe(0);
    expect(s.execute("[ \\( a = b \\) -o b != c ]").exitCode).toBe(0);
    expect(s.execute('[ -z "" ] && [ -n x ] && [ abc ] && [ a == a ]').exitCode).toBe(0);
    expect(s.execute("[ ]").exitCode).toBe(1);
    expect(s.execute("[ a \\< b ]").exitCode).toBe(0);
    expect(s.execute("[ -a mission.txt ] && [ ! -a nope ]").exitCode).toBe(0);
  });

  it("erreurs : code 2", () => {
    const s = makeSession();
    expect(s.execute("test abc -gt 1")).toMatchObject({ stderr: "bash: test: abc: integer expression expected", exitCode: 2 });
    expect(s.execute("test 99999999999999999999 -gt 1")).toMatchObject({
      stderr: "bash: test: 99999999999999999999: integer expression expected",
      exitCode: 2,
    });
    expect(s.execute("[ 1 -eq 1")).toMatchObject({ stderr: "bash: [: missing `]'", exitCode: 2 });
    expect(s.execute("[ a b ]")).toMatchObject({ stderr: "bash: [: a: unary operator expected", exitCode: 2 });
    expect(s.execute("[ a -x b ]")).toMatchObject({ stderr: "bash: [: -x: binary operator expected", exitCode: 2 });
  });
});

describe("test : chaque opérateur de la page de manuel fonctionne", () => {
  // [expression, résultat attendu] ; chaque opérateur documenté y figure au moins une fois.
  const cases: [string, boolean][] = [
    ["-e mission.txt", true], ["-e absent", false], ["-a mission.txt", true],
    ["-f mission.txt", true], ["-f notes", false], ["-d notes", true], ["-d mission.txt", false],
    ["-L lien", true], ["-h lien", true], ["-L mission.txt", false],
    ["-p mission.txt", false], ["-S mission.txt", false], ["-b /dev/null", false], ["-c /dev/null", true],
    ["-s mission.txt", true], ["-s vide", false],
    ["-r mission.txt", true], ["-w mission.txt", true], ["-x notes", true], ["-x mission.txt", false],
    ["-u suid", true], ["-g suid", false], ["-k /tmp", true], ["-k notes", false],
    ["-O mission.txt", true], ["-G mission.txt", true], ["-O /etc", false],
    ["-z ''", true], ["-z a", false], ["-n a", true], ["-n ''", false],
    ["a = a", true], ["a == b", false], ["a != b", true],
    ["2 -eq 2", true], ["2 -ne 2", false], ["1 -lt 2", true], ["2 -le 2", true], ["3 -gt 2", true], ["2 -ge 3", false],
    ["neuf -nt mission.txt", true], ["mission.txt -nt neuf", false], ["mission.txt -nt absent", true], ["absent -nt mission.txt", false],
    ["mission.txt -ot neuf", true], ["neuf -ot mission.txt", false], ["absent -ot mission.txt", true], ["mission.txt -ot absent", false],
    ["lien -ef mission.txt", true], ["neuf -ef mission.txt", false], ["absent -ef absent", false],
    ["! -e absent", true], ["-e mission.txt -a -d notes", true], ["-e absent -o -d notes", true],
    ["\\( -e absent -o -d notes \\) -a a = a", true],
  ];

  it("test et [ : résultats de bash", () => {
    // Horloge qui avance d'une seconde à chaque lecture : « neuf » est plus récent que mission.txt.
    let tick = 0;
    const s = makeSession(makeTestWorld(() => new Date(Date.UTC(2026, 11, 8, 13, 32, tick++))));
    s.execute("ln -s mission.txt lien; touch vide; echo x > suid; chmod 4755 suid; chmod 1777 /tmp 2>/dev/null");
    s.execute("echo plus tard > neuf");
    for (const [expr, expected] of cases) {
      expect(s.execute(`test ${expr}`), `test ${expr}`).toMatchObject({ stderr: "", exitCode: expected ? 0 : 1 });
      expect(s.execute(`[ ${expr} ]`), `[ ${expr} ]`).toMatchObject({ stderr: "", exitCode: expected ? 0 : 1 });
    }
  });

  it("chaque opérateur cité par la page est essayé ci-dessus", () => {
    const page = createDefaultRegistry().get("test")!.manual;
    const documented = new Set((page.options ?? []).flatMap(([form, text]) => `${form} ${text}`.match(/(?<![\w-])(-[a-zA-Z]{1,2}|==|!=|=|!)(?![\w])/g) ?? []));
    const tried = new Set(cases.flatMap(([e]) => e.split(" ")));
    expect([...documented].filter((op) => !tried.has(op))).toEqual([]);
  });
});

describe("echo et printf", () => {
  it("echo -n, -e, -E", () => {
    const s = makeSession();
    expect(out(s, "echo -e 'a\\tb'")).toBe("a\tb\n");
    expect(out(s, "echo -n a")).toBe("a");
    expect(out(s, "echo -ne 'x\\n'")).toBe("x\n");
    expect(out(s, "echo -E 'a\\tb'")).toBe("a\\tb\n");
    expect(out(s, "echo -e 'a\\cb'")).toBe("a");
    expect(out(s, "echo -x")).toBe("-x\n");
  });

  it("printf : conversions, réutilisation du format, erreurs", () => {
    const s = makeSession();
    expect(out(s, "printf '%s-%d\\n' a 4")).toBe("a-4\n");
    expect(out(s, "printf '%s\\n' a b c")).toBe("a\nb\nc\n");
    expect(out(s, "printf '[%5s|%-3s|%03d|%x|%o|%5.2f|%%|%c]\\n' ab c 7 255 8 3.14159 xyz")).toBe("[   ab|c  |007|ff|10| 3.14|%|x]\n");
    expect(out(s, "printf '%b' 'a\\tb\\n'")).toBe("a\tb\n");
    expect(out(s, "printf '%d %s|\\n'")).toBe("0 |\n");
    expect(s.execute("printf '%d\\n' abc")).toMatchObject({ stdout: "0\n", stderr: "bash: printf: abc: invalid number", exitCode: 1 });
    expect(s.execute("printf '%d\\n' 99999999999999999999")).toMatchObject({
      stdout: "9223372036854775807\n",
      stderr: "bash: printf: warning: 99999999999999999999: Numerical result out of range",
      exitCode: 1,
    });
    expect(out(s, "printf '%u %x %d %o\\n' -1 -1 010 8")).toBe("18446744073709551615 ffffffffffffffff 8 10\n");
    expect(out(s, "printf '%*s|%-*s|\\n' 3 a -3 b")).toBe("  a|b  |\n");
    expect(out(s, "printf '%.120f' 1")).toBe(`1.${"0".repeat(120)}`);
    expect(s.execute("printf '%d' 3.5")).toMatchObject({ stdout: "3", stderr: "bash: printf: 3.5: invalid number", exitCode: 1 });
    const t = performance.now();
    const big = s.execute("printf '%0100000000d' 1 | head -1");
    expectQuick(performance.now() - t, 1000);
    expect(big.stderr).toBe("");
    expect(s.execute("printf")).toMatchObject({ stderr: "printf: usage: printf [-v var] format [arguments]", exitCode: 2 });
  });

  it("printf : nombres à virgule de C, arrondi exact à égalité vers le pair (formateur partagé avec awk)", () => {
    const s = makeSession();
    expect(out(s, "printf '%.0f %.0f %.1f %.2f %.0e|\\n' 2.5 3.5 0.25 0.125 25")).toBe("2 4 0.2 0.12 2e+01|\n");
    expect(out(s, "printf '%g %g %g %G %e %#g %+.3f\\n' 1e20 100000 0.0001 1e-10 0 1 3.14159")).toBe("1e+20 100000 0.0001 1E-10 0.000000e+00 1.00000 +3.142\n");
    expect(out(s, "printf '%f %f %g\\n' inf -inf nan")).toBe("inf -inf nan\n");
    const t = performance.now();
    const r = s.execute("for i in $(seq 1 200); do printf '%.1000000g' 0.1; done | wc -c");
    expectQuick(performance.now() - t, 1000);
    expect(r.stdout).toBe("11400\n");
  });

  it("true, false, :", () => {
    const s = makeSession();
    expect(out(s, "false; echo $?; true; echo $?; false; :; echo $?")).toBe("1\n0\n0\n");
    expect(s.execute(":").exitCode).toBe(0);
    expect(s.execute(": a b c").exitCode).toBe(0);
  });
});

describe("exit", () => {
  it("sans argument : code de la dernière commande", () => {
    const s = makeSession();
    expect(s.execute("false; exit").exitCode).toBe(1);
  });
});

describe("options : comportement conforme aux pages de manuel", () => {
  it("umask -p, type -f pris en charge ; pwd -P, clear -x, history -c refusés ; history n", () => {
    const s = makeSession();
    expect(out(s, "umask -p")).toBe("umask 0022\n");
    expect(out(s, "type -f cd")).toBe("cd is a shell builtin\n");
    for (const [line, tool, opt] of [["pwd -P", "pwd", "-P"], ["pwd -L", "pwd", "-L"], ["clear -x", "clear", "-x"], ["history -c", "history", "-c"], ["history -w", "history", "-w"]]) {
      expect(s.execute(line), line).toMatchObject({ stdout: "", stderr: `${tool}: option '${opt}' non simulée dans CyberLab. Tape « man ${tool} » pour les options disponibles.`, exitCode: 2 });
    }
    s.execute("echo a");
    expect(out(s, "history 2")).toMatch(/^ {4}\d+ {2}echo a\n {4}\d+ {2}history 2\n$/);
    expect(s.execute("history x")).toMatchObject({ stderr: "bash: history: x: numeric argument required", exitCode: 1 });
  });
});
