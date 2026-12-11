import { describe, expect, it } from "vitest";
import { expectQuick, PERF } from "../../testing/timing";
import { ReplayBudgetError } from "../../shell/budget";
import type { ShellSession } from "../../shell/session";
import { makeSession } from "../../testing/fixtures";
import { parseProgram } from "./parser";

/** Revue de Task 7, tour de corrections 1 : chaque cas se termine vite, avec un message de borne ou la bonne sortie. */

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

function fast(s: ShellSession, line: string, ms = 1000) {
  const t = performance.now();
  const r = s.execute(line);
  expectQuick(performance.now() - t, ms, line.slice(0, 80));
  expect(r.stderr, line.slice(0, 80)).not.toContain("erreur interne");
  return r;
}

describe("awk : fix round 1 (revue de Task 7)", () => {
  it("C1 : %g, %e, %f de très grande précision (sprintf, CONVFMT, OFMT) : comptés, vite, exacts", () => {
    const s = makeSession();
    for (const prog of [
      'BEGIN { while (1) x = sprintf("%.1000000g", 0.1) }',
      'BEGIN { while (1) x = sprintf("%.1000000e", 0.1) }',
      'BEGIN { while (1) x = sprintf("%#.1000000g", 1e-300) }',
      'BEGIN { while (1) x = sprintf("%1000000g", 0.1) }',
      'BEGIN { CONVFMT = "%.1000000g"; while (1) x = (i++ + 0.1) "" }',
      'BEGIN { OFMT = "%.1000000g"; while (1) print 0.1 }',
      'BEGIN { CONVFMT = "%900000.2f"; while (1) a[1.5] = 1 }',
    ]) {
      const r = fast(s, `awk '${prog}' > /dev/null`);
      expect(r.stderr, prog).toMatch(/plus de 1000000 instructions|trop de texte traité/);
    }
    expect(out(s, `awk 'BEGIN { x = sprintf("%.1000000g", 0.1); print x, length(x) }'`)).toBe("0.1000000000000000055511151231257827021181583404541015625 57\n");
    expect(out(s, `awk 'BEGIN { print sprintf("%.1000000g", 1e300) == sprintf("%.400g", 1e300), sprintf("%#.30g", 0.5) }'`)).toBe("1 0.500000000000000000000000000000\n");
    expect(fast(s, `for i in $(seq 30); do awk 'BEGIN { while (1) x = sprintf("%.1000000g", 0.1) }'; done`, 3000).stderr).toContain("(CyberLab) arrêt");
  });

  it("I1 : opérandes de $ très imbriqués, CONVFMT/OFMT numériques, remplacements qui amplifient", () => {
    const s = makeSession();
    const dollar = "$";
    expect(fast(s, `awk 'BEGIN { x = ${dollar}${"-+".repeat(20000)}1 }'`)).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("trop imbriqué") });
    expect(fast(s, `awk 'BEGIN { x = ${dollar}${"!".repeat(30000)}1 }'`).stderr).toContain("trop imbriqué");
    expect(out(s, "echo 'a b c' | awk '{ print $-+-+1, $-(-2) }'")).toBe("a b\n");
    // Comme gawk : la valeur de CONVFMT/OFMT est le format (un nombre est d'abord converti avec %.6g).
    expect(fast(s, "awk 'BEGIN { CONVFMT = 0.5; x = 1.5 \"\"; print x; OFMT = 0.5; print 1.5 }'")).toMatchObject({ stdout: "0.5\n0.5\n", exitCode: 0 });
    expect(fast(s, "awk 'BEGIN { CONVFMT = \"%s\"; x = 1.5 \"\"; print x; OFMT = \"%s\"; print 2.5 }'").stdout).toBe("1.5\n2.5\n");
    const amp = (n: number) => `r = "&"; while (length(r) < ${n}) r = r r`;
    expect(fast(s, `awk 'BEGIN { ${amp(1000000)}; x = sprintf("%1000s", ""); gsub(/.*/, r, x); print length(x) }'`).stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(fast(s, `awk 'BEGIN { ${amp(500000)}; x = sprintf("%900s", ""); n = sub(/.*/, r, x); print n }'`).stderr).toBe("awk: (CyberLab) chaîne limitée à 1 Mio");
    expect(out(s, `awk 'BEGIN { x = "ab"; gsub(/b/, "[&&\\\\&]", x); print x }'`)).toBe("a[bb&]\n");
  });

  it("I2 : expressions entre crochets lues en temps linéaire, motif littéral borné à 256 caractères", () => {
    const s = makeSession();
    const t = performance.now();
    expect(() => parseProgram("/" + "[]]".repeat(21000) + "/")).toThrow(/motif trop long/);
    expectQuick(performance.now() - t, 50);
    expect(out(s, "echo 'a]b' | awk '/[]]/'")).toBe("a]b\n");
    expect(out(s, "echo 'a/b' | awk '/[/]/ { print \"ok\" }'")).toBe("ok\n");
    expect(out(s, "echo 'a^]b' | awk '/[^]]b/'")).toBe("");
    expect(out(s, "echo 'a^xb' | awk '/[^]]b/'")).toBe("a^xb\n");
    s.execute(`P='/${"[]]".repeat(21000)}/'`);
    const r = fast(s, 'for i in $(seq 1000); do awk "$P" /dev/null; done', 2000);
    expect(r.stderr).toContain("motif trop long");
  });

  it("M3 : ARGV/ARGC modifiés dans BEGIN, break/continue hors boucle, constantes octales et hexadécimales, %x hors limites", () => {
    const s = makeSession();
    expect(s.execute("echo x | awk 'BEGIN { ARGV[1] = \"nope\"; ARGC = 2 } { print }'")).toMatchObject({
      stderr: "awk: fatal: cannot open file `nope' for reading: No such file or directory",
      exitCode: 2,
    });
    expect(out(s, "echo y | awk 'BEGIN { ARGV[1] = \"\" } { print }' mission.txt")).toBe("y\n");
    expect(out(s, "echo y | awk 'BEGIN { delete ARGV[1] } { print }' mission.txt")).toBe("y\n");
    expect(out(s, "awk 'BEGIN { ARGV[1] = \"mission.txt\"; ARGC = 2 } { print }'")).toBe("Bienvenue\n");
    expect(out(s, "awk 'BEGIN { ARGC = 1 } { print }' mission.txt < /dev/null")).toBe("");
    expect(s.execute("echo x | awk '{ continue; print \"after\" }'")).toMatchObject({ stderr: "awk: cmd. line:1: error: `continue' is not allowed outside a loop", exitCode: 1 });
    expect(s.execute("echo x | awk '{ break }'")).toMatchObject({ stderr: "awk: cmd. line:1: error: `break' is not allowed outside a loop or switch", exitCode: 1 });
    expect(out(s, "awk 'BEGIN { while (1) { if (1) break }; for (k in a) continue; print \"ok\" }'")).toBe("ok\n");
    expect(out(s, "awk 'BEGIN { print 011, 0x1A, 0X1f, 019, 0.5, \"011\" + 0, \"0x1A\" + 0 }'")).toBe("9 26 31 19 0.5 11 0\n");
    expect(out(s, "awk 'BEGIN { printf \"%x|%d|%X|%o|%u\\n\", 2^70, 2^70, 255, -1, -1 }'")).toBe("1.18059e+21|1180591620717411303424|FF|1777777777777777777777|18446744073709551615\n");
    expect(out(s, "awk 'BEGIN { printf \"[%.0d]\\n\", 0 }'")).toBe("[]\n");
  });

  it("M6 : caractères comptés en unités UTF-16 partout (length, substr, FS vide, split vide)", () => {
    const s = makeSession();
    expect(out(s, "echo 😀a | awk -F '' '{ print NF, length($0), substr($0, 3) }'")).toBe("3 3 a\n");
    expect(out(s, "awk 'BEGIN { print split(\"😀a\", t, \"\"), length(\"😀a\") }'")).toBe("3 3\n");
  });

  it("M7 : shouldStop vu en moins de 200 ms sur une ligne coûteuse", () => {
    // Projet perf : arrêt demandé 30 ms après le début de la ligne, vu en moins de 200 ms. Suite par défaut
    // (déterministe) : arrêt demandé au 3e contrôle, qui doit arriver pendant la ligne coûteuse.
    let t0 = 0;
    let calls = 0;
    const s = makeSession(undefined, { shouldStop: () => t0 > 0 && (PERF ? performance.now() - t0 > 30 : ++calls > 2) });
    s.execute("printf '%0250000d\\n' 0 > z");
    for (const line of ["awk '{ gsub(/(0*1)*/, \"x\") }' z", "awk '{ while (1) gsub(/0/, \"0\") }' z"]) {
      t0 = performance.now();
      calls = 0;
      expect(() => s.execute(line), line).toThrow(ReplayBudgetError);
      expectQuick(performance.now() - t0, 200, line);
      if (!PERF) expect(calls, line).toBe(3);
      t0 = 0;
    }
  });
});
