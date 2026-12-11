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

  // Les commandes des indices 3, tapées telles quelles, valident chaque objectif : src/missions/missions.test.ts.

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
    // Une fouille par le contenu lit les deux fichiers du code : le premier lu donne le chemin (un seul).
    const grep = out(run, 'grep -r "CYBERLAB" .');
    expect(grep.lines.sort()).toEqual([`./2024/clients/divers/.code-passation:${FLAG}`, `./2025/reunions/compte-rendu-12.txt:- Code de passation, à donner à Sophie par le remplaçant : ${FLAG}`].sort());
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["par-nom"]);
    // Ouvrir ensuite l'autre fichier ne change plus le chemin.
    run.execute(`cat ${NOTE}`);
    expect(run.pathsAchieved()).toEqual(["par-nom"]);
    // Exploration à la main : ls -laR montre le fichier caché.
    const ls = play(["ls -laR archives/2024/clients"]);
    expect(ls.session.world.attacker.vfs.kind(HIDDEN)).toBe("file");
    expect(ls.execute("ls -laR archives/2024/clients").stdout).toContain(".code-passation");
  });

  it("déplacer ou copier l'export ne le supprime pas : il ne doit en rester aucune copie", () => {
    const moved = play([`mv ${BIG} /tmp/`]);
    expect(done(moved)).toEqual([]);
    moved.execute("rm /tmp/export-complet-2023.csv");
    expect(done(moved)).toEqual(["gros-fichier"]);

    // Renommé sur place, puis le dossier entier déplacé, puis copié (cp -r) : suivi à chaque étape.
    const run = play([`mv ${BIG} archives/2023/exports/vieux.csv`, "mv archives/2023 /tmp/old", "cp -r /tmp/old ~/back", "cat /tmp/old/exports/vieux.csv > /tmp/b.csv"]);
    expect(out(run, "find / -size +100k 2>/dev/null").lines.sort()).toEqual(["/home/recrue/back/exports/vieux.csv", "/tmp/b.csv", "/tmp/old/exports/vieux.csv"]);
    expect(done(run)).toEqual([]);
    run.execute("rm -r /tmp/old ~/back");
    expect(done(run)).toEqual([]);
    run.execute("rm /tmp/b.csv");
    expect(done(run)).toEqual(["gros-fichier"]);

    // Copie puis suppression de l'original : la copie reste ; un extrait passé par un tube n'est pas suivi.
    const copy = play([`cp ${BIG} /tmp/x.csv`, `rm ${BIG}`, "head -n 3 /tmp/x.csv | sort > /tmp/extrait.csv"]);
    expect(done(copy)).toEqual([]);
    copy.execute("rm /tmp/x.csv");
    expect(done(copy)).toEqual(["gros-fichier"]);
    // Redirections d'entrée : cat < export > x, cat > y < export.
    const redirect = play([`cat < ${BIG} > /tmp/a.csv`, `cat > /tmp/b.csv < ${BIG}`, `rm ${BIG}`]);
    expect(done(redirect)).toEqual([]);
    redirect.execute("rm /tmp/a.csv");
    expect(done(redirect)).toEqual([]);
    redirect.execute("rm /tmp/b.csv");
    expect(done(redirect)).toEqual(["gros-fichier"]);
    // Lire l'export puis écrire autre chose n'en fait pas une copie.
    const unrelated = play([`head -n 2 ${BIG}`, "ls > liste.txt", `rm ${BIG}`]);
    expect(done(unrelated)).toEqual(["gros-fichier"]);
    // Plusieurs sources dans un même mv : suivi par le nom.
    const many = play([`mv ${BIG} archives/2023/exports/export-clients-2023.csv /tmp`]);
    expect(done(many)).toEqual([]);
    many.execute("find /tmp -name 'export-complet*' -delete");
    expect(done(many)).toEqual(["gros-fichier"]);
  });

  it("copier un dossier (cp -r) n'ouvre pas le fichier du code : le chemin vient du premier fichier ouvert", () => {
    const run = play(["cp -r archives/2024 /tmp/sauvegarde", `cat ${NOTE}`, `cat ${HIDDEN}`, `submit ${FLAG}`]);
    expect(run.pathsAchieved()).toEqual(["par-date"]);
    // Toute l'arborescence copiée (le dernier fichier lu par cp est l'un des deux) : le chemin vient de
    // la commande qui suit, quelle qu'elle soit.
    for (const [setup, first, path] of [
      [["cp -r archives /tmp/a"], HIDDEN, "par-nom"],
      [["cp -r archives /tmp/a"], NOTE, "par-date"],
      [["cp -r archives /tmp/a", "ls"], HIDDEN, "par-nom"],
      [["cp -r archives/2025 /tmp/r"], HIDDEN, "par-nom"],
      [[`cp ${HIDDEN} ${NOTE} /tmp/`], HIDDEN, "par-nom"],
      [[`cp ${HIDDEN} ${NOTE} /tmp/`], NOTE, "par-date"],
    ] as const) {
      const other = first === HIDDEN ? NOTE : HIDDEN;
      const r = play([...setup, `cat ${first}`, `cat ${other}`, `submit ${FLAG}`]);
      expect(r.pathsAchieved(), `${setup.join(" ; ")} ; cat ${first}`).toEqual([path]);
    }
    // Copier seulement ne retrouve pas le code (rien n'est affiché).
    const copied = play(["cp -r archives /tmp/a", `cp ${HIDDEN} /tmp/h`]);
    expect(done(copied)).not.toContain("code");
    // Une lecture par redirection d'entrée ouvre bien le fichier.
    const redirected = play([`cat < ${HIDDEN}`, `cat ${NOTE}`, `submit ${FLAG}`]);
    expect(redirected.pathsAchieved()).toEqual(["par-nom"]);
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
    const run = play(["cat bienvenue.txt", "cat .consignes", `rm ${BIG}`, `cat ${NOTE}`, `submit ${FLAG}`]);
    expect(run.progress()).toEqual({ done: 5, total: 5, captured: true });
    expect(MissionRun.restore(def, run.actions(), { clock }).progress()).toEqual({ done: 5, total: 5, captured: true });
  });
});
