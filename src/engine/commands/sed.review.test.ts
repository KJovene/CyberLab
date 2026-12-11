import { describe, expect, it } from "vitest";
import { expectQuick, PERF } from "../testing/timing";
import { ReplayBudgetError } from "../shell/budget";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession, makeSession } from "../testing/fixtures";
import { TEMP_ATTEMPTS, tempName } from "./sed";

/** Revue de Task 7, tour de corrections 1 : chaque cas se termine vite, avec un message de borne ou la bonne sortie. */

const H = "/home/recrue";
const out = (s: ShellSession, line: string) => s.execute(line).stdout;

function fast(s: ShellSession, line: string, ms = 1000) {
  const t = performance.now();
  const r = s.execute(line);
  expectQuick(performance.now() - t, ms, line.slice(0, 80));
  expect(r.stderr, line.slice(0, 80)).not.toContain("erreur interne");
  return r;
}

describe("sed : fix round 1 (revue de Task 7)", () => {
  it("I1 : un remplacement qui amplifie est refusé avant d'être construit", () => {
    const s = makeSession();
    const G = "printf '%01000000d\\n' 0 | ";
    expect(fast(s, `${G}sed 's/.*/${"&".repeat(600)}/' | wc -c`).stderr).toBe("sed: (CyberLab) espace de travail limité à 1 Mio");
    expect(fast(s, `${G}sed 's/.*/&&/' | wc -c`).stderr).toBe("sed: (CyberLab) espace de travail limité à 1 Mio");
    expect(fast(s, "printf '%0400000d\\n' 0 | sed 's/\\(0*\\)/\\1\\1\\1/' | wc -c").stderr).toBe("sed: (CyberLab) espace de travail limité à 1 Mio");
    expect(out(s, "echo ab | sed 's/\\(a\\)\\(b\\)/\\2\\1\\2&/'")).toBe("babab\n");
  });

  it("M2 : a\\, i\\, c\\ sur une ligne gardent les blancs de tête (GNU)", () => {
    const s = makeSession();
    expect(out(s, "printf 'a\\n' | sed '1a\\  indented'")).toBe("a\n  indented\n");
    expect(out(s, "printf 'a\\n' | sed '1i\\  avant'")).toBe("  avant\na\n");
    expect(out(s, "printf 'a\\n' | sed -e '1c\\' -e '   remplacé'")).toBe("   remplacé\n");
    expect(out(s, "printf 'a\\n' | sed '1a   sans barre'")).toBe("a\nsans barre\n");
  });

  it("M4 : nom temporaire déjà pris : échec comme mkstemp, jamais d'écrasement", () => {
    const s = makeSession();
    s.execute("echo x > f");
    for (let k = 0; k < TEMP_ATTEMPTS; k++) s.world.attacker.vfs.write(`${H}/${tempName(`${H}/f:2`, k)}`, `garde ${k}\n`);
    const r = s.execute("sed -i s/x/y/ f");
    expect(r.exitCode).toBe(4);
    expect(r.stderr).toMatch(/^sed: couldn't open temporary file \.\/sed[A-Za-z0-9]{6}: File exists$/);
    expect(out(s, "cat f")).toBe("x\n");
    expect(s.world.attacker.vfs.read(`${H}/${tempName(`${H}/f:2`, 0)}`)).toBe("garde 0\n");
  });

  it("M5 : pas de file_read quand le fichier temporaire ne peut pas être créé", () => {
    const a = makeAccountsSession();
    const before = a.events.all().length;
    expect(a.execute("sed -i s/1/2/ /etc/passwd").stderr).toMatch(/^sed: couldn't open temporary file \/etc\/sed[A-Za-z0-9]{6}: Permission denied$/);
    expect(a.events.all().slice(before).filter((e) => e.type === "file_read")).toEqual([]);
  });

  it("M7 : shouldStop vu en moins de 200 ms sur une ligne coûteuse", () => {
    // Projet perf : arrêt demandé 30 ms après le début de la ligne, vu en moins de 200 ms. Suite par défaut
    // (déterministe) : arrêt demandé au 3e contrôle, qui doit arriver pendant la ligne coûteuse.
    let t0 = 0;
    let calls = 0;
    const s = makeSession(undefined, { shouldStop: () => t0 > 0 && (PERF ? performance.now() - t0 > 30 : ++calls > 2) });
    s.execute("printf '%0250000d\\n' 0 > z");
    for (const line of ["sed 's/\\(0*1\\)*/x/g' z", `sed '${Array(999).fill("y/0/1/").join(";")}' z`]) {
      t0 = performance.now();
      calls = 0;
      expect(() => s.execute(line), line).toThrow(ReplayBudgetError);
      expectQuick(performance.now() - t0, 200, line);
      if (!PERF) expect(calls, line).toBe(3);
      t0 = 0;
    }
  });
});
