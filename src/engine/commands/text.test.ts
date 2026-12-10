import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";
import { ReplayBudgetError } from "../shell/budget";
import type { Command } from "./types";

const nmapStub: Command = {
  name: "nmap",
  summary: "Scanner de ports.",
  manual: "MANUEL NMAP",
  run: () => ({ stdout: "", exitCode: 0 }),
};

function run(line: string) {
  return makeSession().execute(line);
}

describe("echo", () => {
  it("affiche", () => expect(run("echo a b").stdout).toBe("a b\n"));
  it("-n", () => expect(run("echo -n a").stdout).toBe("a"));
});

describe("grep", () => {
  it("pipe", () => expect(run("cat notes/todo.txt | grep vis").stdout).toBe("visiter\n"));
  it("-i", () => expect(run("grep -i SCAN notes/todo.txt").stdout).toBe("scanner\n"));
  it("aucun résultat", () => expect(run("grep zzz notes/todo.txt").exitCode).toBe(1));
  it("-v", () => expect(run("grep -v scanner notes/todo.txt").stdout).toBe("visiter\n"));
  it("-n", () => expect(run("grep -n vis notes/todo.txt").stdout).toBe("2:visiter\n"));
  it("-c : nombre de lignes, par fichier s'il y en a plusieurs", () => {
    expect(run("grep -c i notes/todo.txt")).toMatchObject({ stdout: "1\n", exitCode: 0 });
    expect(run("grep -cv zz notes/todo.txt notes/todo.txt").stdout).toBe("notes/todo.txt:2\nnotes/todo.txt:2\n");
    expect(run("grep -c zz notes/todo.txt")).toMatchObject({ stdout: "0\n", exitCode: 1 });
  });
  it("plusieurs fichiers", () =>
    expect(run("grep Bien mission.txt notes/todo.txt").stdout).toBe("mission.txt:Bienvenue\n"));
  it("regex invalide : repli sous-chaîne", () => expect(run("grep -n '(' notes/todo.txt").exitCode).toBe(1));
  it("option non simulée", () => expect(run("grep -z a b").exitCode).toBe(2));
});

describe("head / tail", () => {
  it("head -n 1", () => expect(run("head -n 1 notes/todo.txt").stdout).toBe("scanner\n"));
  it("head -1", () => expect(run("head -1 notes/todo.txt").stdout).toBe("scanner\n"));
  it("tail -n 1", () => expect(run("tail -n 1 notes/todo.txt").stdout).toBe("visiter\n"));
  it("défaut 10 lignes, stdin", () =>
    expect(run("cat notes/todo.txt | tail").stdout).toBe("scanner\nvisiter\n"));
  it("fichier absent", () => expect(run("head nope").exitCode).toBe(1));
});

describe("base64", () => {
  it("encode", () => expect(run("echo -n bonjour | base64").stdout).toBe("Ym9uam91cg==\n"));
  it("décode", () => expect(run("echo Ym9uam91cg== | base64 -d").stdout).toBe("bonjour"));
  it("accents UTF-8", () => {
    const s = makeSession();
    const enc = s.execute("echo -n été | base64").stdout;
    expect(s.execute(`echo ${enc.trim()} | base64 -d`).stdout).toBe("été");
  });
});

describe("identité, clear, history", () => {
  it("whoami", () => expect(run("whoami").stdout).toBe("recrue\n"));
  it("id", () => expect(run("id").stdout).toBe("uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),27(sudo)\n"));
  it("clear", () => expect(run("clear").clear).toBe(true));
  it("history", () => {
    const s = makeSession();
    s.execute("echo a b");
    expect(s.execute("history").stdout).toBe("    1  echo a b\n    2  history\n");
  });
});

describe("help / man", () => {
  it("help liste chaque commande avec son summary", () => {
    const s = makeSession();
    const out = s.execute("help").stdout;
    for (const n of s.registry.names()) {
      expect(out).toContain(s.registry.get(n)!.summary);
    }
    const width = Math.max(...s.registry.names().map((n) => n.length));
    expect(out).toContain(`  ${"cat".padEnd(width)}  Affiche le contenu de fichiers.`);
  });
  it("man affiche le manuel", () => {
    const s = makeSession();
    s.registry.register(nmapStub);
    expect(s.execute("man nmap").stdout).toBe("MANUEL NMAP\n");
  });
  it("man inconnu", () => {
    expect(run("man inconnu")).toMatchObject({ stderr: "No manual entry for inconnu", exitCode: 16 });
  });
  it("chaque commande a un vrai manuel", () => {
    const s = makeSession();
    for (const n of s.registry.names()) expect(s.registry.get(n)!.manual.length).toBeGreaterThan(40);
  });
});

describe("garde-fous (DoS)", () => {
  it("grep : un motif catastrophique se termine vite avec le bon résultat", () => {
    const s = makeSession();
    const t = performance.now();
    const r = s.execute(`echo ${"a".repeat(60)}! | grep -E "(a+)+b"`);
    expect(performance.now() - t).toBeLessThan(200);
    expect(r.exitCode).toBe(1);
    expect(s.execute(`echo ${"a".repeat(60)}b | grep -E "(a+)+b"`).exitCode).toBe(0);
  });

  it("grep : motif trop long refusé", () => {
    expect(run(`grep ${"a".repeat(257)} mission.txt`)).toMatchObject({ exitCode: 2 });
  });

  it("l'amplification par >> s'arrête au plafond, sans exception", () => {
    const s = makeSession();
    s.execute(`echo ${"x".repeat(400)} > a`);
    const cat = `cat ${Array(40).fill("a").join(" ")} >> a`;
    let err = "";
    for (let i = 0; i < 6 && !err; i++) err = s.execute(cat).stderr;
    expect(err).toBe("cat: write error: No space left on device");
    expect(s.execute("cat a").stdout.length).toBeLessThanOrEqual(1024 * 1024 + 100);
    expect(s.execute(`echo ${"y".repeat(400)} >> a`).stderr).toBe("");
    const big = makeSession();
    big.execute(`echo ${"x".repeat(400)} > a`);
    const r = big.execute(`echo ${"z".repeat(300)} > b`);
    expect(r.exitCode).toBe(0);
  });

  it("message d'écriture d'echo", () => {
    const s = makeSession();
    s.execute(`echo ${"x".repeat(400)} > a`);
    for (let i = 0; i < 4; i++) s.execute(`cat ${Array(40).fill("a").join(" ")} >> a`);
    expect(s.execute("echo hello >> a").stderr).toMatch(/^(bash: echo: write error: No space left on device)?$/);
  });

  it("sortie d'une commande tronquée à 1 Mio", () => {
    const s = makeSession();
    s.execute(`echo ${"x".repeat(400)} > a`);
    s.execute(`cat ${Array(40).fill("a").join(" ")} > b`);
    s.execute(`cat ${Array(40).fill("b").join(" ")} > c`);
    const r = s.execute(`cat ${Array(20).fill("b").join(" ")} | cat`);
    expect(r.stdout.length).toBeLessThanOrEqual(1024 * 1024 + 60);
  });
});

describe("garde-fous : entrées et durée d'une commande", () => {
  const many = (f: string, n: number) => Array(n).fill(f).join(" ");
  /** Fichier dense : ~230 Kio de lignes vides (n) et de texte (d). */
  function heavy() {
    const s = makeSession();
    s.execute(`echo '${"\n".repeat(470)}' > l`);
    s.execute(`cat ${many("l", 60)} > m`);
    s.execute(`cat ${many("m", 8)} > n`);
    s.execute(`echo ${"x".repeat(480)} > b`);
    s.execute(`cat ${many("b", 60)} > c`);
    s.execute(`cat ${many("c", 8)} > d`);
    return s;
  }
  const timed = (s: ReturnType<typeof makeSession>, line: string) => {
    const t = performance.now();
    const r = s.execute(line);
    return { r, ms: performance.now() - t };
  };

  it("plus de 64 fichiers : Argument list too long", () => {
    const s = heavy();
    for (const tool of ["cat", "grep -n a", "head", "tail", "ls", "sort", "wc", "sha256sum", "cut -f1", "nl", "strings", "tee", "paste", "rev", "column -t"]) {
      const { r } = timed(s, `${tool} ${many("n", 65)}`);
      expect(r.stderr).toBe(`bash: /usr/bin/${tool.split(" ")[0]}: Argument list too long`);
    }
  });

  it("l'entrée cumulée est limitée à 1 Mio, rapidement", () => {
    const s = heavy();
    for (const line of [`grep -n '' ${many("n", 64)}`, `grep -v x ${many("n", 64)}`, `tail -n 999999 ${many("n", 64)}`, `cat ${many("d", 64)}`]) {
      const { r, ms } = timed(s, line);
      expect(ms).toBeLessThan(300);
      // grep lit fichier par fichier : sa sortie peut atteindre 1 Mio (tronquée par le shell) avant l'entrée.
      expect(`${r.stderr}${r.stdout}`).toMatch(/\(CyberLab\) (entrée limitée à 1 Mio par commande|sortie tronquée à 1 Mio)/);
      expect(r.stdout.length).toBeLessThan(4 * 1024 * 1024);
    }
  });

  it("chaîne de base64 : chaque étage reste borné", () => {
    const s = heavy();
    const { r, ms } = timed(s, `cat ${many("d", 5)} | base64${" | base64".repeat(25)}`);
    expect(ms).toBeLessThan(1500); // borne généreuse : la charge de la suite complète fait varier le temps
    expect(r.stdout.length).toBeLessThanOrEqual(1024 * 1024 + 60);
  });

  it("chaîne de base64 de 55 étages : arrêtée par le travail de la ligne (en jeu comme au rejeu), vite", () => {
    const s2 = makeSession();
    s2.execute(`echo ${"x".repeat(480)} > b`);
    s2.execute(`cat ${many("b", 60)} > c`);
    s2.execute(`cat ${many("c", 8)} > d`);
    // Chaque étage lit et écrit environ 1 Mio : 8 192 unités sur les 100 000 de la ligne. La chaîne
    // s'arrête d'elle-même après une douzaine d'étages, sans dépendre du budget de temps.
    const t0 = performance.now();
    const r = s2.execute(`cat ${many("d", 5)} | base64${" | base64".repeat(54)}`);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r.stderr).toContain("base64: (CyberLab) arrêt : trop de texte traité sur cette ligne");
    expect(r.stdout).toBe("");
  });

  it("tube coûteux sous le travail de la ligne : shouldStop l'interrompt dans une commande", () => {
    let armed = false;
    let calls = 0;
    const s2 = makeSession(undefined, { shouldStop: () => armed && ++calls > 5 });
    s2.execute(`echo ${"x".repeat(480)} > b`);
    s2.execute(`cat ${many("b", 60)} > c`);
    armed = true;
    expect(() => s2.execute("cat c c c c | sort | uniq -c | sort -rn")).toThrow(ReplayBudgetError);
    expect(calls).toBe(6);
  });

  it("base64 : aller-retour correct, y compris non-ASCII", () => {
    const s = makeSession();
    expect(s.execute("echo -n héllo → monde | base64").stdout).toBe(Buffer.from("héllo → monde").toString("base64") + "\n");
    expect(s.execute(`echo -n ${Buffer.from("héllo → monde").toString("base64")} | base64 -d`).stdout).toBe("héllo → monde");
  });

  it("grep : expression trop grosse refusée, motifs usuels acceptés", () => {
    const s = heavy();
    for (const p of ["[a-z]{1000}", "(a{999}b|a{999}c)", "((a{30}){30}){30}", "(a{8}){8}{8}{8}"]) {
      expect(timed(s, `grep -E '${p}' d`).r).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("trop grosse") });
    }
    expect(s.execute("grep -nE 'x{3}' b").exitCode).toBe(0);
  });

  it("shouldStop interrompt une commande en cours", () => {
    let stop = false;
    const s = makeSession(undefined, { shouldStop: () => stop });
    s.execute(`echo ${"x".repeat(400)} > a`);
    stop = true;
    expect(() => s.execute("cat a a")).toThrow(ReplayBudgetError);
    expect(() => s.execute("grep x a a")).toThrow(ReplayBudgetError);
  });

  it("grep : programme compilé trop gros (captures imbriquées, {0,n}) refusé", () => {
    const s = heavy();
    const nested = "(".repeat(122) + "." + ")".repeat(122) + "{254}[^a]";
    for (const p of [nested, "(a{0,2}){120}[^a]"]) {
      const { r, ms } = timed(s, `grep -E '${p}' b`);
      expect(ms).toBeLessThan(300);
      expect(r).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("trop grosse") });
    }
  });

  it("grep : motif honnête sur une ligne de 1 Mio, rapide ou refusé", () => {
    const s = heavy();
    s.execute(`echo -n ${"a".repeat(480)} > a`);
    s.execute(`cat ${many("a", 60)} > e1`);
    s.execute(`cat ${many("e1", 8)} > e2`);
    for (const p of [".{254}[^a]", "(a|b)*a(a|b){20}c"]) {
      const { r, ms } = timed(s, `cat ${many("e2", 4)} | grep -E '${p}'`);
      expect(ms).toBeLessThan(300);
      expect([1, 2]).toContain(r.exitCode);
    }
    const costly = timed(s, `grep -iE '[a-z]{200}[^a-z]' e2`);
    expect(costly.r.exitCode).toBe(2);
    expect(costly.r.stderr).toContain("motif trop coûteux pour une ligne aussi longue");
    expect(costly.ms).toBeLessThan(300);
  });

  it("grep : budget contrôlé avant chaque ligne", () => {
    let calls = 0;
    let armed = false;
    let stopAt = Infinity;
    const s = makeSession(undefined, { shouldStop: () => armed && ++calls >= stopAt });
    s.execute("echo x > one");
    s.execute(`cat ${many("one", 11)} > eleven`);
    s.execute(`cat ${many("one", 21)} > many`);
    const count = (line: string) => {
      calls = 0;
      armed = true;
      s.execute(line);
      armed = false;
      return calls;
    };
    // Un appel de shouldStop de plus par ligne lue : 10 lignes de plus => exactement 10 contrôles de plus.
    const base = count("grep zzz one");
    expect(count("grep zzz eleven") - base).toBe(10);
    expect(count("grep -v zzz eleven") - base).toBe(10);
    // Arrêt demandé au k-ième contrôle : l'exception part avant la ligne suivante, quel que soit k.
    const total = count("grep zzz many");
    for (let k = 1; k <= total; k++) {
      stopAt = k;
      calls = 0;
      armed = true;
      expect(() => s.execute("grep zzz many")).toThrow(ReplayBudgetError);
      expect(calls).toBe(k);
      armed = false;
    }
    stopAt = Infinity;
  });

  it("ls : la sortie est bornée pendant la construction", () => {
    const s = heavy();
    const { r, ms } = timed(s, `ls -l ${many("/tmp", 64)}`);
    expect(ms).toBeLessThan(300);
    expect(r.stdout.length).toBeLessThanOrEqual(1024 * 1024 + 100);
  });
});
