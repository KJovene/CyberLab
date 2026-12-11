import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { getMission, missions } from "../index";
import { EXPECTED_LIST, INTACT, listIsCorrect, reportAllOk, reportShowsDamage } from "./world";

const def = getMission("linux-donnees")!;
const START = new Date("2026-12-10T09:00:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "coupe-aa.pdf";
const DL = "/home/recrue/telechargements";
const NAS = "/mnt/nas/projets/tilleuls/structura-indice-b";
const URL = "http://depot.structura.test/livraisons/tilleuls-indice-c/";
const CHECK = `cd ${DL} && sha256sum -c SHA256SUMS > ~/verification.txt`;
const LIST = `awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | sed 's/^mailto://' | tr 'A-Z' 'a-z' | sort -u > ~/liste-diffusion.txt`;

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { startedAt: START });
  for (const l of lines) run.execute(l);
  return run;
}
const file = (run: MissionRun, path: string) => run.session.world.attacker.vfs.read(path);

describe("Bases Linux 5 — transformer des données", () => {
  it("est enregistrée dans le parcours Linux, ouverte, sans correction", () => {
    expect(def).toMatchObject({ order: 14, domain: "linux", difficulty: 2, xp: 120, scope: ["10.10.14.10"] });
    expect(def).not.toHaveProperty("requires");
    expect(def.correction).toBeUndefined();
    expect(missions.indexOf(def)).toBe(7);
    expect(def.paths.map((p) => p.id)).toEqual(["depot", "sauvegarde"]);
    expect(def.objectives.map((o) => o.id)).toEqual(["ticket", "verifier", "reparer", "liste", "flag"]);
  });

  // Les commandes des indices 3, tapées telles quelles, valident chaque objectif : src/missions/missions.test.ts.

  it("au départ : un seul fichier abîmé, de même taille que l'original ; le nom n'est écrit nulle part", () => {
    const run = new MissionRun(def, { startedAt: START });
    expect(run.execute("cat ticket.txt").stdout).toContain("~/telechargements");
    // Même taille que la version du dépôt : seule l'empreinte le distingue.
    expect(file(run, `${DL}/${FLAG}`)).not.toBe(INTACT[FLAG]);
    expect(file(run, `${DL}/${FLAG}`).length).toBe(INTACT[FLAG].length);
    expect(run.execute(`curl ${URL}`).stdout).toMatch(new RegExp(`coupe-aa\\.pdf +${new TextEncoder().encode(INTACT[FLAG]).length}\\n`));
    expect(run.execute(`ls -l ${DL}/coupe-aa.pdf`).stdout).toContain(` ${new TextEncoder().encode(INTACT[FLAG]).length} `);
    // Aucun fichier ne désigne le fichier abîmé (journal de téléchargement, mention dans un fichier…).
    const vfs = run.session.world.attacker.vfs;
    const mentions = vfs.tree("/").filter((p) => vfs.lstat(p)?.kind === "file" && !p.endsWith("SHA256SUMS") && vfs.read(p).includes(FLAG));
    expect(mentions).toEqual([]);
    expect(done(run)).toEqual(["ticket"]);
  });

  it("sha256sum -c depuis un autre dossier ne lit rien : le compte rendu ne compte pas", () => {
    const run = play(["sha256sum -c telechargements/SHA256SUMS > verification.txt"]);
    expect(file(run, "/home/recrue/verification.txt")).toContain("lisez-moi.txt: FAILED open or read");
    expect(done(run)).toEqual([]);
  });

  it("solution de référence (« dépôt ») : vérifier, retélécharger, revérifier, tirer la liste, répondre", () => {
    const run = play(["cat ticket.txt", CHECK]);
    expect(file(run, "/home/recrue/verification.txt")).toBe(
      "lisez-moi.txt: OK\nnote-de-calcul.pdf: OK\nplan-fondations.pdf: OK\nplan-rdc.pdf: OK\nplan-etage.pdf: OK\ncoupe-aa.pdf: FAILED\ndetails-ferraillage.pdf: OK\nmaquette.ifc: OK\n",
    );
    expect(done(run)).toEqual(["ticket", "verifier"]);
    run.execute(`curl ${URL}coupe-aa.pdf > coupe-aa.pdf`);
    expect(done(run)).toEqual(["ticket", "verifier", "reparer"]);
    expect(run.execute("sha256sum -c SHA256SUMS")).toMatchObject({ stderr: "", exitCode: 0 });
    run.execute(LIST);
    expect(done(run)).toEqual(["ticket", "verifier", "reparer", "liste"]);
    expect(run.execute("grep -c mailto ~/liste-diffusion.txt").stdout).toBe("0\n");
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["depot"]);
  });

  it("chemin « sauvegarde » : la copie du NAS, vérifiée par son empreinte, puis copiée", () => {
    const run = play([CHECK, `sha256sum ${NAS}/coupe-aa.pdf`, `grep coupe-aa SHA256SUMS`, `cp ${NAS}/coupe-aa.pdf .`, "cd", LIST]);
    expect(done(run)).toEqual(["verifier", "reparer", "liste"]);
    run.execute(`submit ${FLAG}`);
    expect(run.pathsAchieved()).toEqual(["sauvegarde"]);
  });

  it("robustesse : tube et tee, cat > fichier, détour par /tmp, cut et grep pour la liste, vérification refaite après", () => {
    // Vérifié à l'écran, curl | tee, compte rendu enregistré après la réparation (tout OK) : tout compte.
    const tee = play([`cd ${DL}`, "sha256sum -c SHA256SUMS | grep FAILED > /tmp/f", `curl -s ${URL}coupe-aa.pdf | tee coupe-aa.pdf > /dev/null`, "sha256sum -c SHA256SUMS 2>&1 | tee ~/verification.txt"]);
    expect(file(tee, "/home/recrue/verification.txt")).not.toContain("FAILED");
    expect(done(tee)).toEqual(["verifier", "reparer"]);
    // Le compte rendu qui montre le fichier abîmé n'a pas été gardé : la réparation était « à l'aveugle » pour Sophie.
    expect(tee.execute(`submit ${FLAG}`).stderr).toContain("remplacée avant d'avoir été vérifiée");
    const kept = play([`cd ${DL}`, "sha256sum -c SHA256SUMS > ~/verification.txt", `curl -s ${URL}coupe-aa.pdf | tee coupe-aa.pdf > /dev/null`, "sha256sum -c SHA256SUMS 2>&1 | tee ~/verification.txt"]);
    kept.execute(`submit ${FLAG}`);
    expect(kept.pathsAchieved()).toEqual(["depot"]);

    // Copie du NAS par cat et redirection ; téléchargement par un fichier temporaire puis mv.
    const cat = play([CHECK, `cat ${NAS}/coupe-aa.pdf > ${DL}/coupe-aa.pdf`, `submit ${FLAG}`]);
    expect(cat.pathsAchieved()).toEqual(["sauvegarde"]);
    const tmp = play([CHECK, `curl ${URL}coupe-aa.pdf > /tmp/c.pdf`, `cat ${NAS}/lisez-moi.txt`, `mv /tmp/c.pdf ${DL}/coupe-aa.pdf`, `submit ${FLAG}`]);
    expect(done(tmp)).toEqual(["verifier", "reparer", "flag"]);
    expect(tmp.pathsAchieved()).toEqual(["depot"]);
    const viaTmp = play([CHECK, `cp ${NAS}/coupe-aa.pdf /tmp/c.pdf`, `curl ${URL}`, `cp /tmp/c.pdf ${DL}/coupe-aa.pdf`, `submit ${FLAG}`]);
    expect(viaTmp.pathsAchieved()).toEqual(["sauvegarde"]);

    // Liste par grep, cut, sed, tr, sort | uniq ; par awk seul (tolower, sub).
    const cut = play([`grep ';oui$' ~/export/clients.csv | cut -d';' -f4 | sed 's/mailto://' | tr '[:upper:]' '[:lower:]' | sort | uniq > ~/liste-diffusion.txt`]);
    expect(done(cut)).toEqual(["liste"]);
    const awk = play([`awk -F';' '$6 == "oui" { e = tolower($4); sub(/^mailto:/, "", e); if (!(e in vu)) print e; vu[e] = 1 }' ~/export/clients.csv > ~/liste-diffusion.txt`]);
    expect(done(awk)).toEqual(["liste"]);
  });

  it("les fausses bonnes idées ne comptent pas : toute la sauvegarde recopiée, liste incomplète ou sale", () => {
    // Toute la sauvegarde de l'indice B recopiée : le fichier abîmé est réparé, mais cinq autres sont maintenant périmés.
    const all = play([CHECK, `cp ${NAS}/*.pdf ${NAS}/*.ifc ${NAS}/*.txt ${DL}/`]);
    expect(done(all)).toEqual(["verifier"]);
    expect(all.execute(`cd ${DL}; sha256sum -c SHA256SUMS`).stdout).toContain("plan-rdc.pdf: FAILED");
    // Avec la liste de l'indice B recopiée aussi, sha256sum -c ne voit plus rien : la livraison reste jugée sur l'indice C.
    const sums = play([CHECK, `cp ${NAS}/* ${DL}/`, `cd ${DL}; sha256sum -c SHA256SUMS > /tmp/v.txt`]);
    expect(file(sums, "/tmp/v.txt")).not.toContain("FAILED");
    expect(done(sums)).toEqual(["verifier"]);
    // Les fichiers périmés retéléchargés un à un : la livraison redevient intacte, copie du NAS pour le fichier abîmé.
    for (const name of ["lisez-moi.txt", "note-de-calcul.pdf", "plan-rdc.pdf", "plan-etage.pdf", "maquette.ifc"]) all.execute(`curl ${URL}${name} > ${name}`);
    expect(done(all)).toEqual(["verifier", "reparer"]);
    all.execute(`submit ${FLAG}`);
    expect(all.pathsAchieved()).toEqual(["sauvegarde"]);

    // Fichier supprimé, fichier recopié depuis une autre source abîmée : pas réparé.
    const rm = play([CHECK, `rm ${DL}/coupe-aa.pdf`, `cp ${NAS}/plan-rdc.pdf ${DL}/coupe-aa.pdf`]);
    expect(done(rm)).toEqual(["verifier"]);

    // Listes fausses : sans nettoyage, sans minuscules, avec doublons, avec l'en-tête, avec les clients qui ont refusé.
    for (const wrong of [
      `awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | tr 'A-Z' 'a-z' | sort -u`,
      `awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | sed 's/^mailto://' | sort -u`,
      `awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | sed 's/^mailto://' | tr 'A-Z' 'a-z'`,
      `cut -d';' -f4 ~/export/clients.csv | sed 's/^mailto://' | tr 'A-Z' 'a-z' | sort -u`,
    ]) {
      const run = play([`${wrong} > ~/liste-diffusion.txt`]);
      expect(done(run), wrong).toEqual([]);
    }
    expect(listIsCorrect(`${EXPECTED_LIST.join("\n")}\n`)).toBe(true);
    expect(listIsCorrect(`${[...EXPECTED_LIST].reverse().join("\n")}\n`)).toBe(true);
    expect(listIsCorrect(`${EXPECTED_LIST.join("\n")}\n${EXPECTED_LIST[0]}\n`)).toBe(false);
    expect(listIsCorrect(`${EXPECTED_LIST.slice(1).join("\n")}\n`)).toBe(false);
    expect(EXPECTED_LIST.length).toBeGreaterThan(50);
    expect(EXPECTED_LIST.every((e) => /^[a-z0-9.]+@example\.(com|org|net)$/.test(e))).toBe(true);

    // Compte rendu partiel (--quiet ne montre que les échecs), ou d'une autre livraison : refusé.
    expect(reportShowsDamage("coupe-aa.pdf: FAILED\n")).toBe(false);
    expect(reportAllOk("coupe-aa.pdf: OK\n")).toBe(false);
    const quiet = play([`cd ${DL} && sha256sum -c --quiet SHA256SUMS > ~/verification.txt`]);
    expect(done(quiet)).toEqual([]);
    const nas = play([`cd ${NAS} && sha256sum -c ${DL}/SHA256SUMS > ~/verification.txt`]);
    expect(done(nas)).toEqual([]);
  });

  it("avant la vérification et la réparation, submit répond pareil à un bon et à un mauvais nom (P7-R31)", () => {
    const run = play([`cd ${DL}`]);
    const gate = run.execute("submit plan-rdc.pdf");
    expect(gate).toMatchObject({ stdout: "", exitCode: 1 });
    expect(gate.stderr).toContain("Sophie attend d'abord le compte rendu de la vérification");
    expect(run.execute(`submit ${FLAG}`)).toEqual(gate);
    // Tous les noms essayés en boucle : rien n'est capturé ni enregistré.
    run.execute("for f in *; do submit $f; done");
    expect(run.phase()).toBe("attack");
    expect(run.events.all().some((e) => e.type === "flag_submitted")).toBe(false);
    // Vérifié mais pas réparé : toujours le même message.
    run.execute("sha256sum -c SHA256SUMS > ~/verification.txt");
    expect(run.execute(`submit ${FLAG}`)).toEqual(gate);
    expect(run.execute("submit plan-rdc.pdf")).toEqual(gate);
    // Réparé : la réponse est jugée (mauvais noms refusés, le bon capture).
    run.execute(`curl ${URL}coupe-aa.pdf > coupe-aa.pdf`);
    for (const wrong of ["coupe-aa", "COUPE-AA.PDF", "plan-rdc.pdf", `${DL}/coupe-aa.pdf`, "SHA256SUMS"]) {
      expect(run.execute(`submit ${wrong}`), wrong).toMatchObject({ stderr: "[-] Flag incorrect. Vérifie ce que tu as copié.", exitCode: 1 });
    }
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["depot"]);
  });

  it("vérifier l'ancienne livraison ne compte pas : un compte rendu tout OK ne vaut que sur une livraison intacte", () => {
    // Indice B recopié avec sa liste : sha256sum -c dit tout OK, mais ce n'est pas la livraison reçue.
    const old = play([`cp ${NAS}/* ${DL}/`, `cd ${DL} && sha256sum -c SHA256SUMS > ~/verification.txt`]);
    expect(file(old, "/home/recrue/verification.txt")).not.toContain("FAILED");
    expect(done(old)).toEqual([]);
    expect(old.execute(`submit ${FLAG}`).stderr).toContain("Sophie attend d'abord");
    // Réparé d'abord (sans compte rendu), puis vérifié : tout OK sur la vraie livraison, cela compte.
    const after = play([`curl ${URL}coupe-aa.pdf > ${DL}/coupe-aa.pdf`, `cd ${DL} && sha256sum -c SHA256SUMS > ~/verification.txt`]);
    expect(done(after)).toEqual(["verifier", "reparer"]);
    // Réparé et vérifié sur la même ligne : les fichiers sont jugés avant le compte rendu.
    const same = play([`cd ${DL}; curl ${URL}coupe-aa.pdf > coupe-aa.pdf; sha256sum -c SHA256SUMS > ~/verification.txt`]);
    expect(done(same)).toEqual(["verifier", "reparer"]);
  });

  it("P7-R34 : réparée à l'aveugle (tout retéléchargé avant toute vérification), la réponse reste fermée", () => {
    const blind = play([`cd ${DL}`]);
    blind.execute(`awk '{print $2}' SHA256SUMS | xargs -I{} bash -c 'curl -s ${URL}{} > {}'`);
    for (const name of ["lisez-moi.txt", "note-de-calcul.pdf", "plan-fondations.pdf", "plan-rdc.pdf", "plan-etage.pdf", "coupe-aa.pdf", "details-ferraillage.pdf", "maquette.ifc"]) {
      blind.execute(`curl -s ${URL}${name} > ${name}`);
    }
    blind.execute("sha256sum -c SHA256SUMS > ~/verification.txt");
    expect(file(blind, "/home/recrue/verification.txt")).not.toContain("FAILED");
    expect(done(blind)).toEqual(["verifier", "reparer"]);
    const refused = blind.execute(`submit ${FLAG}`);
    expect(refused).toMatchObject({ stdout: "", exitCode: 1 });
    expect(refused.stderr).toContain("La livraison a été remplacée avant d'avoir été vérifiée");
    for (const name of ["lisez-moi.txt", "plan-rdc.pdf", "maquette.ifc"]) expect(blind.execute(`submit ${name}`)).toEqual(refused);
    blind.execute("ls | xargs -n1 submit");
    expect(blind.phase()).toBe("attack");
    expect(blind.events.all().some((e) => e.type === "flag_submitted")).toBe(false);
    // Vérifié puis réparé sur la même ligne : le compte rendu montre le fichier abîmé, la réponse est recevable.
    const same = play([`cd ${DL}; sha256sum -c SHA256SUMS > ~/verification.txt; curl -s ${URL}coupe-aa.pdf > coupe-aa.pdf`]);
    expect(same.execute(`submit ${FLAG}`).exitCode).toBe(0);
  });

  it("déplacé puis remis tel quel sur la même ligne : la livraison reste réparée ; supprimé, elle ne l'est plus", () => {
    const run = play([CHECK, `curl ${URL}coupe-aa.pdf > coupe-aa.pdf`, "mv plan-rdc.pdf /tmp/p; mv /tmp/p plan-rdc.pdf", "touch plan-rdc.pdf"]);
    expect(done(run)).toEqual(["verifier", "reparer"]);
    run.execute("rm plan-rdc.pdf");
    expect(done(run)).toEqual(["verifier"]);
    run.execute(`curl ${URL}plan-rdc.pdf > plan-rdc.pdf`);
    expect(done(run)).toEqual(["verifier", "reparer"]);
  });

  it("xargs : les copies de sauvegarde des fichiers abîmés vérifiées puis recopiées d'un coup (indice 3)", () => {
    const run = play([CHECK, `grep FAILED ~/verification.txt | cut -d: -f1 | xargs -I{} sha256sum ${NAS}/{}`]);
    expect(run.execute(`grep FAILED ~/verification.txt | cut -d: -f1 | xargs -I{} sha256sum ${NAS}/{}`).stdout).toBe(`${file(run, `${DL}/SHA256SUMS`).split("\n").find((l) => l.endsWith("coupe-aa.pdf"))!.split(" ")[0]}  ${NAS}/coupe-aa.pdf\n`);
    run.execute(`grep FAILED ~/verification.txt | cut -d: -f1 | xargs -I{} cp ${NAS}/{} ~/telechargements/`);
    expect(done(run)).toEqual(["verifier", "reparer"]);
    run.execute(`submit ${FLAG}`);
    expect(run.pathsAchieved()).toEqual(["sauvegarde"]);
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const run = play(["cat ticket.txt", CHECK, `curl ${URL}coupe-aa.pdf > coupe-aa.pdf`, LIST, `submit ${FLAG}`]);
    expect(run.progress()).toEqual({ done: 5, total: 5, captured: true });
    const restored = MissionRun.restore(def, run.actions(), { startedAt: START });
    expect(restored.progress()).toEqual({ done: 5, total: 5, captured: true });
    expect(restored.pathsAchieved()).toEqual(["depot"]);
  });
});
