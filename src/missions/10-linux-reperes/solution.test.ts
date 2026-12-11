import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { getMission, missions } from "../index";

const def = getMission("linux-reperes")!;
const clock = () => new Date("2026-12-10T09:00:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "CYBERLAB{passation_retrouvee}";
const BIG = "/home/recrue/archives/2023/exports/export-complet-2023.csv";
const HIDDEN = "/home/recrue/archives/2024/clients/divers/.code-passation";
const NOTE = "/home/recrue/archives/2025/reunions/compte-rendu-12.txt";

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { clock });
  for (const l of lines) run.execute(l);
  return run;
}
const out = (run: MissionRun, line: string) => {
  const r = run.execute(line);
  return { ...r, lines: r.stdout.split("\n").filter(Boolean) };
};

describe("Bases Linux 1 — premiers pas sur le poste", () => {
  it("est enregistrée dans le parcours Linux, ouverte, sans correction", () => {
    expect(def).toMatchObject({ order: 10, domain: "linux", difficulty: 1, xp: 80, scope: ["10.10.10.10"] });
    expect(def).not.toHaveProperty("requires");
    expect(def.correction).toBeUndefined();
    expect(missions.indexOf(def)).toBe(3);
    expect(def.paths.map((p) => p.id)).toEqual(["par-nom", "par-date"]);
  });

  it("donne un guide et 3 indices non vides par objectif, le dernier étant une commande exacte", () => {
    expect(def.objectives.map((o) => o.id)).toEqual(["lire-bienvenue", "consignes", "gros-fichier", "code", "flag"]);
    for (const o of def.objectives) {
      expect(o.guide?.trim()).toBeTruthy();
      expect(o.hints).toHaveLength(3);
      for (const h of o.hints) expect(h.trim()).not.toBe("");
      expect(o.hints[2]).toMatch(/^Tape exactement : /);
    }
  });

  it("les commandes des derniers indices, dans l'ordre, valident chaque objectif : chemin « par le nom »", () => {
    const run = new MissionRun(def, { clock });
    def.objectives.forEach((o, i) => {
      const line = o.hints[2].replace(/^Tape exactement : /, "");
      expect(run.execute(line).exitCode, line).toBe(0);
      expect(done(run), line).toEqual(def.objectives.slice(0, i + 1).map((x) => x.id));
    });
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["par-nom"]);
  });

  it("solution de référence : ls -la, find par taille, find par nom (le fichier caché et un modèle sans code)", () => {
    const run = new MissionRun(def, { clock });
    expect(out(run, "ls").lines).toEqual(["Documents", "archives", "bienvenue.txt"]);
    expect(run.execute("cat bienvenue.txt").stdout).toContain("ls -a");
    // Fichiers cachés : seulement avec -a.
    const la = run.execute("ls -la").stdout;
    for (const name of [".consignes", ".bashrc", ".profile"]) expect(la).toContain(name);
    expect(run.execute("cat .consignes").stdout).toContain("-size");
    expect(done(run)).toEqual(["lire-bienvenue", "consignes"]);

    // Un seul fichier de plus de 100 Ko, ancien.
    expect(out(run, "find ~/archives -size +100k").lines).toEqual([BIG]);
    expect(run.execute(`rm ${BIG}`).exitCode).toBe(0);
    expect(out(run, "find ~/archives -size +100k").lines).toEqual([]);
    expect(done(run)).toContain("gros-fichier");

    // Par le nom : le fichier caché et un modèle de fiche (sans le code).
    expect(out(run, 'find ~/archives -name "*passation*"').lines.sort()).toEqual([
      HIDDEN,
      "/home/recrue/archives/2024/modeles/passation-modele.txt",
    ]);
    expect(run.execute("cat archives/2024/modeles/passation-modele.txt").stdout).not.toContain("CYBERLAB{");
    expect(done(run)).not.toContain("code");
    expect(run.execute(`cat ${HIDDEN}`).stdout).toContain(FLAG);
    expect(done(run)).toEqual(["lire-bienvenue", "consignes", "gros-fichier", "code"]);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["par-nom"]);
  });

  it("chemin « par la date » : find -mtime ne trouve que la dernière note de Julien dans les archives", () => {
    const run = play(["cat bienvenue.txt", "cat .consignes", "find ~/archives -size +100k -delete"]);
    expect(done(run)).toEqual(["lire-bienvenue", "consignes", "gros-fichier"]);
    expect(out(run, "find ~/archives -type f -mtime -2").lines).toEqual([NOTE]);
    // Sans -type f, les dossiers modifiés apparaissent aussi : celui de la note (écrite en même temps) et
    // celui de l'export, que la suppression vient de modifier.
    expect(out(run, "find ~/archives -mtime -1").lines).toEqual(["/home/recrue/archives/2023/exports", "/home/recrue/archives/2025/reunions", NOTE]);
    // Dans tout le dossier personnel : aussi les mots du jour et de la veille.
    expect(out(run, "find ~ -type f -mtime -2").lines.sort()).toEqual(["/home/recrue/.consignes", NOTE, "/home/recrue/bienvenue.txt"].sort());
    expect(run.execute("less archives/2025/reunions/compte-rendu-12.txt").stdout).toContain(FLAG);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["par-date"]);
  });

  it("robustesse : d'autres commandes valident aussi chaque objectif (cd + less, head, find -exec rm, mv, grep -r)", () => {
    const run = play([
      "cd /home/recrue",
      "less bienvenue.txt",
      "head -n 3 .consignes",
      "cd archives",
      "find . -size +100k -exec rm {} \\;",
    ]);
    expect(done(run)).toEqual(["lire-bienvenue", "consignes", "gros-fichier"]);
    // Une fouille par le contenu lit tous les fichiers : les deux fichiers du code, donc les deux chemins.
    const grep = out(run, 'grep -r "CYBERLAB" .');
    expect(grep.lines.sort()).toEqual([`./2024/clients/divers/.code-passation:${FLAG}`, `./2025/reunions/compte-rendu-12.txt:- Code de passation, à donner à Sophie par le remplaçant : ${FLAG}`].sort());
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["par-nom", "par-date"]);

    // Déplacer l'export hors des archives libère aussi l'arborescence (mv émet file_deleted à l'ancien chemin).
    const mv = play([`mv ${BIG} /tmp/`]);
    expect(done(mv)).toEqual(["gros-fichier"]);
    // Exploration à la main : ls -laR montre le fichier caché.
    const ls = play(["ls -laR archives/2024/clients"]);
    expect(ls.session.world.attacker.vfs.kind(HIDDEN)).toBe("file");
    expect(ls.execute("ls -laR archives/2024/clients").stdout).toContain(".code-passation");
  });

  it("supprimer un autre fichier, ou seulement lire le modèle, ne valide rien", () => {
    const run = play([
      "rm archives/2023/exports/export-clients-2023.csv",
      "cat archives/2024/modeles/passation-modele.txt",
      "ls -la archives/2024/clients/divers",
    ]);
    expect(done(run)).toEqual([]);
    expect(run.pathsAchieved()).toEqual([]);
  });

  it("refuse les mauvais codes", () => {
    const run = new MissionRun(def, { clock });
    for (const wrong of ["CYBERLAB{passation}", "cyberlab{passation_retrouvee}", "CYBERLAB{passation_retrouvee", "passation_retrouvee"]) {
      expect(run.execute(`submit ${wrong}`).exitCode, wrong).toBe(1);
    }
    expect(run.phase()).toBe("attack");
    expect(done(run)).toEqual([]);
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const lines = def.objectives.map((o) => o.hints[2].replace(/^Tape exactement : /, ""));
    const run = play(lines);
    expect(run.progress()).toEqual({ done: 5, total: 5, captured: true });
    expect(MissionRun.restore(def, run.actions(), { clock }).progress()).toEqual({ done: 5, total: 5, captured: true });
  });
});
