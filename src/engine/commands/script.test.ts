import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";

function run(line: string) {
  return makeSession().execute(line);
}

describe("python / python3 / node (aide et formes non simulées)", () => {
  it("help liste python, python3 et node", () => {
    const out = run("help").stdout;
    expect(out).toMatch(/^ {2}python +\S/m);
    expect(out).toMatch(/^ {2}python3 +\S/m);
    expect(out).toMatch(/^ {2}node +\S/m);
  });

  it("man python explique en français comment écrire et lancer un script", () => {
    const { stdout, exitCode } = run("man python");
    expect(exitCode).toBe(0);
    expect(stdout).toContain("python <fichier>");
    expect(stdout).toContain("onglet Code");
    expect(stdout).toContain("~/scripts");
    expect(stdout).toContain("Ctrl+C");
    // Pas de réseau simulé en Python (P3-R7) : l'aide le dit.
    expect(stdout).toContain("fetch");
  });

  it("man node explique le Node simulé (console et fetch)", () => {
    const { stdout } = run("man node");
    expect(stdout).toContain("node <fichier>");
    expect(stdout).toContain("console.log");
    expect(stdout).toContain("fetch");
    expect(run("man python3").stdout).toContain("python3 <fichier>");
  });

  it("sans fichier : l'interpréteur interactif n'est pas simulé", () => {
    const out = run("python");
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("interactif");
    expect(out.stderr).toContain("python <fichier>");
    expect(run("node").stderr).toContain("node <fichier>");
  });

  it("option : non simulée", () => {
    expect(run("python3 -c 'print(1)'")).toMatchObject({
      stderr: "python3: option '-c' non simulée dans CyberLab. Tape « man python3 » pour les options disponibles.",
      exitCode: 2,
    });
  });

  it("arguments du script, tube ou redirection : refusés avec une explication", () => {
    expect(run("python a.py 10.10.0.10").stderr).toContain("arguments");
    const piped = run("node a.js | grep 200");
    expect(piped.stderr).toContain("node a.js");
    expect(piped.stderr).toContain("|");
    expect(run("python a.py > out.txt").exitCode).toBe(2);
    expect(run("python a.py; ls").stderr).toBe(
      "(CyberLab) tape « python » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « python a.py ».",
    );
  });
});
