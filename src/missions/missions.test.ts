import { describe, expect, it } from "vitest";
import { checkFix, fixOriginals } from "../engine/game/fix";
import { MissionRun } from "../engine/game/missionRun";
import { getMission, missions, nextMission } from "./index";

describe("registre des missions", () => {
  it.each(missions.map((m) => [m.id, m] as const))("%s a un périmètre non vide", (_id, m) => {
    expect(m.scope.length).toBeGreaterThan(0);
    for (const addr of m.scope) expect(addr.trim()).not.toBe("");
  });

  // Toute mission livrée hors de la thématique « linux » a une phase de correction (le type la garde facultative :
  // missions de tests, missions Linux sans faille à corriger).
  const withCorrection = missions.filter((m) => m.thematique !== "linux");
  it("toute mission dont la thématique n'est pas « linux » a une correction", () => {
    for (const m of withCorrection) expect(m.correction, m.id).toBeDefined();
  });

  it.each(withCorrection.map((m) => [m.id, m] as const))("%s a une phase de correction complète", (_id, m) => {
    const c = m.correction;
    expect(c).toBeDefined();
    expect(c!.files.length).toBeGreaterThan(0);
    expect(c!.attacks.length).toBeGreaterThan(0);
    expect(c!.functional.length).toBeGreaterThan(0);
    expect(c!.explanation.trim()).not.toBe("");
    expect(c!.reference.length).toBeGreaterThan(0);
    // Le correctif de référence ne touche que des fichiers corrigeables.
    for (const r of c!.reference) expect(c!.files.some((f) => f.host === r.host && f.path === r.path)).toBe(true);
    // Chaque chemin vers le flag est rejoué par au moins une attaque de sa catégorie.
    for (const p of m.paths) expect(c!.attacks.some((a) => a.category === p.category), p.id).toBe(true);
    const ids = [...c!.attacks, ...c!.functional, ...c!.hardening].map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("ordre : les missions d'attaque (0 à 2), puis le parcours Bases Linux (10 à 15), sans correction", () => {
    expect(missions.map((m) => [m.id, m.order, m.thematique])).toEqual([
      ["initiation", 0, "decouverte"],
      ["boulangerie", 1, "web"],
      ["serveur-oublie", 2, "reseau"],
      ["linux-reperes", 10, "linux"],
      ["linux-journaux", 11, "linux"],
      ["linux-droits", 12, "linux"],
      ["linux-processus", 13, "linux"],
      ["linux-donnees", 14, "linux"],
      ["linux-script", 15, "linux"],
    ]);
    for (const m of missions.filter((x) => x.thematique === "linux")) {
      expect(m.correction, m.id).toBeUndefined();
      expect(m.paths.length, m.id).toBeGreaterThanOrEqual(2);
      expect(m.objectives.length, m.id).toBeGreaterThanOrEqual(4);
      expect(m.objectives.length, m.id).toBeLessThanOrEqual(6);
      expect(m.debrief, m.id).toMatch(/CE QUE TU AS APPRIS[\s\S]*SUR UN VRAI SYSTÈME[\s\S]*COMMANDES À RETENIR/);
    }
    const ids = missions.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(missions.map((m) => [m.id, m] as const))("%s : aucune mission exigée (toutes les missions sont ouvertes)", (_id, m) => {
    expect(m).not.toHaveProperty("requires");
    expect(getMission(m.id)).toBe(m);
  });

  it.each(withCorrection.map((m) => [m.id, m] as const))("%s : le correctif de référence passe chaque attaque, test fonctionnel et renforcement", (_id, m) => {
    const r = checkFix(m, m.correction!.reference);
    expect(r.validated).toBe(true);
    for (const t of [...r.attacks, ...r.functional, ...r.hardening]) expect(t.passed, `${t.id} : ${t.detail ?? ""}`).toBe(true);
  });

  it.each(withCorrection.map((m) => [m.id, m] as const))("%s : avec les fichiers d'origine, chaque attaque passe encore", (_id, m) => {
    for (const edits of [[], fixOriginals(m)]) {
      const r = checkFix(m, edits);
      expect(r.validated).toBe(false);
      for (const a of r.attacks) expect(a.passed, a.id).toBe(false);
    }
  });

  /**
   * Indices 3 joués tels quels : `before` (quitter un programme), `after` (réponses aux questions d'un
   * programme interactif : nom, mot de passe), toutes données par les indices 1–2 ou le guide de l'objectif.
   */
  const HINT_RUNS: Record<string, { before?: Record<string, string[]>; after?: Record<string, string[]>; path: string }> = {
    initiation: { path: "commentaire-html" },
    boulangerie: { path: "identifiants-par-defaut" },
    "serveur-oublie": {
      before: { connexion: ["bye"] },
      after: { "ftp-anonyme": ["anonymous", "anonymous"], connexion: ["yes", "Deploy2023!"] },
      path: "mot-de-passe-devine",
    },
    "linux-reperes": { path: "par-nom" },
    "linux-journaux": { path: "tube-direct" },
    "linux-droits": { after: { confier: ["recrue"] }, path: "proprietaire" },
    "linux-processus": { after: { retirer: ["recrue"] }, path: "tuer-d-abord" },
    "linux-donnees": { path: "sauvegarde" },
    "linux-script": { path: "script" },
  };

  it.each(missions.map((m) => [m.id, m] as const))("%s : chaque indice 3 est une seule ligne qui, tapée telle quelle, valide son objectif", (_id, m) => {
    const plan = HINT_RUNS[m.id];
    expect(plan, `${m.id} : ajoute la mission à HINT_RUNS`).toBeDefined();
    // Horloge simulée de la partie (un pas par action), comme en jeu : cron relance au pas suivant.
    const run = new MissionRun(m, { startedAt: new Date("2026-12-10T09:00:00Z") });
    m.objectives.forEach((o, i) => {
      expect(o.hints[2]).toMatch(/^Tape exactement : [^\n]+$/);
      const line = o.hints[2].replace(/^Tape exactement : /, "");
      const told = [o.guide ?? "", o.hints[0], o.hints[1]].join("\n");
      for (const l of plan.before?.[o.id] ?? []) {
        expect(told, l).toContain(l);
        run.execute(l);
      }
      expect(run.execute(line), line).toMatchObject({ exitCode: 0 });
      for (const a of plan.after?.[o.id] ?? []) {
        expect(told, a).toContain(a);
        expect(run.execute(a).exitCode, a).toBe(0);
      }
      expect(run.objectives().filter((x) => x.done).map((x) => x.id), line).toEqual(m.objectives.slice(0, i + 1).map((x) => x.id));
    });
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual([plan.path]);
  });

  it.each(missions.filter((m) => m.thematique === "linux").map((m) => [m.id, m] as const))("%s : /usr/bin et /bin s'accordent avec which (programmes installés, fusion de /usr)", (_id, m) => {
    const run = new MissionRun(m, { clock: () => new Date("2026-12-10T09:00:00Z") });
    expect(run.execute("which cat").stdout).toBe("/usr/bin/cat\n");
    expect(run.execute("ls /usr/bin").stdout.split("\n")).toEqual(expect.arrayContaining(["cat", "grep", "chmod", "find"]));
    expect(run.execute("file /usr/bin/cat").stdout).toMatch(/^\/usr\/bin\/cat: ELF 64-bit LSB pie executable/);
    expect(run.execute("ls -l /").stdout).toMatch(/lrwxrwxrwx 1 root root +\d+ .* bin -> usr\/bin/);
    expect(run.execute("/bin/echo ok").stdout).toBe("ok\n");
    expect(run.execute("/usr/bin/ls /usr/sbin").stdout).toContain("ifconfig");
    // sudo et su sont setuid root ; les liens de la fusion de /usr ont la date d'installation du système.
    expect(run.execute("find / -perm -4000 -type f 2>/dev/null").stdout.split("\n").filter(Boolean).sort()).toEqual(["/usr/bin/su", "/usr/bin/sudo"]);
    expect(run.execute("ls -l /usr/bin/sudo").stdout).toMatch(/^-rwsr-xr-x 1 root root /);
    expect(run.execute("stat -c %Y /bin /sbin /usr/bin/cat").stdout.split("\n").filter(Boolean).every((t, _i, all) => t === all[2])).toBe(true);
    // Les commandes internes seules ne sont pas des programmes.
    expect(run.execute("ls /usr/bin/cd").exitCode).not.toBe(0);
  });

  it("nextMission : la suivante dans l'ordre pas encore réussie (sans aucun verrou), une fois la mission courante réussie", () => {
    expect(nextMission("initiation", [])?.id).toBe("boulangerie");
    expect(nextMission("boulangerie", ["initiation"])?.id).toBe("serveur-oublie");
    // Compte neuf : une mission réussie directement propose la suivante, sans exiger les précédentes.
    expect(nextMission("boulangerie", [])?.id).toBe("serveur-oublie");
    // Après les missions d'attaque, le parcours Bases Linux.
    expect(nextMission("serveur-oublie", [])?.id).toBe("linux-reperes");
    expect(nextMission("linux-reperes", ["serveur-oublie"])?.id).toBe("linux-journaux");
    expect(nextMission("linux-journaux", [])?.id).toBe("linux-droits");
    expect(nextMission("linux-droits", [])?.id).toBe("linux-processus");
    expect(nextMission("linux-processus", [])?.id).toBe("linux-donnees");
    expect(nextMission("linux-donnees", [])?.id).toBe("linux-script");
    // Dernière mission : on repart du début, vers la première pas encore réussie.
    expect(nextMission("linux-script", [])?.id).toBe("initiation");
    expect(nextMission("linux-script", ["initiation"])?.id).toBe("boulangerie");
    // Toutes réussies : rien à proposer.
    const others = missions.map((m) => m.id).filter((id) => id !== "linux-script");
    expect(nextMission("linux-script", others)).toBeUndefined();
    // Mission rejouée : la suivante non réussie, même plus loin.
    expect(nextMission("initiation", ["initiation", "boulangerie"])?.id).toBe("serveur-oublie");
    expect(nextMission("initiation", ["initiation", "boulangerie", "serveur-oublie", "linux-reperes"])?.id).toBe("linux-journaux");
    expect(nextMission("initiation", missions.map((m) => m.id))).toBeUndefined();
  });
});
