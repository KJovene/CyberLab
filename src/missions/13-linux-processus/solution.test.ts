import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { getMission, missions } from "../index";

const def = getMission("linux-processus")!;
const START = new Date("2026-12-10T09:00:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "CYBERLAB{processeur_enfin_libre}";
const CRON = "/etc/cron.d/miniatures";
const PAGE = "curl http://srv-rendu:8080/";
const PASSWORD = "recrue";

/** Partie à l'horloge simulée (un pas par action, comme en jeu) : cron relance au pas suivant. */
function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { startedAt: START });
  for (const l of lines) run.execute(l);
  return run;
}
const page = (run: MissionRun) => run.execute(PAGE).stdout;
const green = (run: MissionRun) => page(run).includes(`Code de clôture du ticket : ${FLAG}`);
const hogPids = (run: MissionRun) => run.execute("pgrep -f miniatures.sh").stdout.split("\n").filter(Boolean).map(Number);
/** Première commande sudo de la partie : elle demande le mot de passe. */
const sudo = (line: string) => [line, PASSWORD];

/** Fichiers de la machine : le code n'est écrit nulle part (seule la supervision le calcule). */
function allFiles(run: MissionRun): string[] {
  const vfs = run.session.world.attacker.vfs;
  return vfs.tree("/").filter((p) => vfs.lstat(p)?.kind === "file").map((p) => vfs.read(p));
}

describe("Bases Linux 4 — processus et services", () => {
  it("est enregistrée dans le parcours Linux, ouverte, sans correction", () => {
    expect(def).toMatchObject({ order: 13, domain: "linux", difficulty: 2, xp: 120, scope: ["10.10.13.10"] });
    expect(def).not.toHaveProperty("requires");
    expect(def.correction).toBeUndefined();
    expect(missions.indexOf(def)).toBe(6);
    expect(def.paths.map((p) => p.id)).toEqual(["tuer-d-abord", "cron-d-abord"]);
    expect(def.objectives.map((o) => o.id)).toEqual(["arreter", "trouver", "retirer", "definitif", "rendu", "flag"]);
  });

  // Les commandes des indices 3, tapées telles quelles, valident chaque objectif : src/missions/missions.test.ts.

  it("au départ : un script de recrue à 98.7 % du processeur, lancé par cron, aucun code", () => {
    const run = new MissionRun(def, { startedAt: START });
    expect(run.execute("cat ticket.txt").stdout).toContain("http://srv-rendu:8080/");
    const top = run.execute("ps aux | sort -k3 -rn | head -1").stdout;
    expect(top).toMatch(/^recrue +(\d+) 98\.7 .* \/bin\/bash \/opt\/miniatures\/miniatures\.sh\n$/);
    const pid = Number(/^recrue +(\d+)/.exec(top)![1]);
    // Son parent est cron (PPID 512), et il est dans le groupe du service cron.
    expect(run.execute("ps -ef").stdout).toMatch(new RegExp(`recrue +${pid} +512 .*miniatures\\.sh`));
    const cron = run.execute("systemctl status cron").stdout;
    expect(cron).toContain("Active: active (running)");
    expect(cron).toContain(`└─${pid} /bin/bash /opt/miniatures/miniatures.sh`);
    expect(run.execute("uptime").stdout).toMatch(/up 14 min, .* load average: 0\.99/);
    expect(run.execute("cat /opt/miniatures/miniatures.sh").stdout).toContain("while true; do");
    expect(run.execute("crontab -l").stderr).toBe("no crontab for recrue");
    expect(run.execute(`cat ${CRON}`).stdout).toContain("* * * * * recrue pgrep -f miniatures.sh > /dev/null || /opt/miniatures/miniatures.sh");
    expect(run.execute("systemctl status rendu").stdout).toContain("/opt/rendu/bin/rendu-worker --port 7070");
    expect(run.execute("ss -tln").stdout).toContain("0.0.0.0:7070");
    const p = page(run);
    expect(p).toContain("[CRITIQUE] processeur");
    expect(p).toMatch(/un processus du compte recrue occupe 98\.7 % du processeur, depuis 13 min \d+ s\n/);
    // La page ne fait pas l'enquête : rien sur cron tant que le processus tourne.
    expect(p).not.toContain("tâche");
    expect(p).toContain("État : 1 alerte critique.");
    expect(p).not.toContain("CYBERLAB{");
    expect(allFiles(run).some((c) => c.includes(FLAG))).toBe(false);
    expect(done(run)).toEqual(["trouver"]);
  });

  it("ss : le service de rendu écoute sur un port que le ticket ne donne pas ; sudo ss -tlnp dit lequel", () => {
    const run = new MissionRun(def, { startedAt: START });
    expect(run.execute("cat ticket.txt").stdout).not.toContain("7070");
    expect(run.execute("ss -tln").stdout).toMatch(/LISTEN .* 0\.0\.0\.0:7070 /);
    // Sans root, pas de processus pour les ports des autres comptes ; la délégation le permet, sous une forme exacte.
    expect(run.execute("ss -tlnp").stdout).not.toContain("rendu-worker");
    run.execute("sudo ss -tlnp");
    const out = run.execute(PASSWORD).stdout;
    expect(out).toMatch(/0\.0\.0\.0:7070 .* users:\(\("rendu-worker",pid=812,fd=3\)\)/);
    expect(out).toMatch(/0\.0\.0\.0:8080 .* users:\(\("supervision",pid=\d+,fd=3\)\)/);
    expect(run.execute("sudo ss -tunap").stderr).toMatch(/^Sorry, user recrue is not allowed/);
    // La page du rendu : en pause tant que le script accapare le processeur (et l'objectif attend la réparation).
    expect(run.execute("curl http://localhost:7070/").stdout).toContain("État : en pause, le processeur est occupé par un autre programme");
    expect(done(run)).toEqual([]);
    const status = run.execute("systemctl status supervision").stdout;
    expect(status).toContain("● supervision.service - Supervision Atelier Lumen (page d'état sur le port 8080)");
    expect(status).toMatch(/Active: active \(running\) since .*; 14min ago/);
    expect(status).toMatch(/CGroup: \/system\.slice\/supervision\.service\n +└─\d+ \/usr\/local\/bin\/supervision/);
    expect(run.execute("systemctl status rendu").stdout).toContain("● rendu.service - File d'attente des rendus 3D");
    expect(run.execute("ls -ld /var/spool/cron/crontabs").stdout).toMatch(/^drwx-wx--T 2 root crontab /);
  });

  it("sudo -l : supprimer un fichier de /etc/cron.d (chacun nommé, sans désigner le coupable) et ss -tlnp ; le reste est refusé", () => {
    const run = play(["sudo -l"]);
    const out = run.execute(PASSWORD).stdout;
    for (const name of ["sauvegarde", "e2scrub_all", "miniatures"]) {
      expect(out).toContain(`/usr/bin/rm /etc/cron.d/${name}, /usr/bin/rm -f /etc/cron.d/${name}`);
    }
    expect(out).toContain("/usr/bin/ss -tlnp");
    expect(run.session.world.attacker.vfs.read("/etc/sudoers")).not.toMatch(/\*/);
    for (const refused of [
      `sudo rm ${CRON} /etc/cron.d/sauvegarde`,
      `sudo rm -rf ${CRON}`,
      "sudo rm -r /etc/cron.d",
      "sudo rm /etc/crontab",
      "sudo rm /etc/sudoers",
      "sudo systemctl stop cron",
      "sudo kill 512",
      "sudo pkill -f miniatures.sh",
      "sudo crontab -u root -l",
      `sudo cat ${CRON}`,
    ]) {
      expect(run.execute(refused).stderr, refused).toMatch(/^Sorry, user recrue is not allowed to execute/);
    }
    expect(run.execute("sudo -i").stderr).toBe("Sorry, user recrue is not allowed to execute '/bin/bash' as root on srv-rendu.");
    // Sans sudo : le fichier est à root, son dossier aussi.
    expect(run.execute(`rm -f ${CRON}`).stderr).toBe(`rm: cannot remove '${CRON}': Permission denied`);
    expect(run.execute(`echo "# vide" > ${CRON}`).stderr).toContain("Permission denied");
    expect(run.execute("systemctl stop cron").stderr).toContain("Access denied");
    // Chemin relatif : ce n'est pas la commande de la règle.
    run.execute("cd /etc/cron.d");
    expect(run.execute("sudo rm miniatures").stderr).toBe("Sorry, user recrue is not allowed to execute '/usr/bin/rm miniatures' as root on srv-rendu.");
    expect(run.execute(`sudo /usr/bin/rm -f ${CRON}`).exitCode).toBe(0);
    // Supprimer la mauvaise tâche est permis… et la supervision le voit (intégrité du système).
    expect(run.execute("sudo rm /etc/cron.d/sauvegarde").exitCode).toBe(0);
    run.execute("pkill -f miniatures.sh");
    const p = page(run);
    expect(p).toContain("/etc/cron.d/sauvegarde : contenu modifié ou supprimé depuis l'installation");
    expect(p).not.toContain("CYBERLAB{");
  });

  it("solution de référence (« tuer d'abord ») : il revient, on trouve cron, on retire la tâche, on l'arrête pour de bon", () => {
    const run = play([PAGE]);
    const first = hogPids(run);
    expect(first).toHaveLength(1);
    run.execute(`kill ${first[0]}`);
    expect(done(run)).toEqual(["arreter"]);
    // Ligne suivante : cron l'a relancé, avec un autre numéro ; la page le voit tout juste démarré.
    const second = hogPids(run);
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first[0]);
    let p = page(run);
    expect(p).toContain("il vient de démarrer : quelque chose l'a lancé il y a moins d'une minute");
    expect(run.events.all()).toContainEqual({ type: "process_respawned", host: "10.10.13.10", pid: second[0], command: "/bin/bash /opt/miniatures/miniatures.sh", user: "recrue" });
    run.execute("ls /etc/cron.d");
    run.execute(`cat ${CRON}`);
    expect(done(run)).toEqual(["arreter", "trouver"]);
    run.execute(`sudo rm ${CRON}`);
    run.execute(PASSWORD);
    expect(done(run)).toEqual(["arreter", "trouver", "retirer"]);
    // La tâche est partie, mais le processus qu'elle a relancé tourne encore.
    expect(hogPids(run)).toEqual(second);
    expect(page(run)).toContain("[CRITIQUE] processeur");
    // La page du rendu avant la fin ne compte pas.
    run.execute("curl http://localhost:7070/");
    run.execute(`kill -9 ${second[0]}`);
    expect(done(run)).toEqual(["arreter", "trouver", "retirer", "definitif"]);
    expect(run.execute("curl http://localhost:7070/").stdout).toContain("État : rendu en cours (maison-dupont-vue-jardin)");
    expect(done(run)).toEqual(["arreter", "trouver", "retirer", "definitif", "rendu"]);
    run.execute("echo une minute plus tard");
    expect(hogPids(run)).toEqual([]);
    p = page(run);
    expect(p).toContain("[OK]       processeur");
    expect(p).toContain("plus aucune tâche ne relance /opt/miniatures/miniatures.sh");
    expect(p).toContain(`Code de clôture du ticket : ${FLAG}`);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["tuer-d-abord"]);
  });

  it("chemin « cron d'abord » : tâche trouvée et retirée, puis processus arrêté : il ne revient jamais", () => {
    const run = play(["systemctl status cron", "grep -r miniatures /etc/cron.d /etc/crontab", ...sudo(`sudo rm -f ${CRON}`)]);
    expect(done(run)).toEqual(["trouver", "retirer"]);
    run.execute("pkill -f miniatures.sh");
    run.execute("ps aux");
    run.execute("ps aux");
    expect(hogPids(run)).toEqual([]);
    expect(run.events.some((e) => e.type === "process_respawned")).toBe(false);
    expect(green(run)).toBe(true);
    run.execute("curl http://localhost:7070/");
    run.execute(`submit ${FLAG}`);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["cron-d-abord"]);
  });

  it("robustesse : tué puis tâche retirée sur la même ligne (sudo déjà validé) ; kill $(pgrep …) ; plusieurs allers-retours", () => {
    // Mot de passe déjà donné : la ligne entière s'exécute avant le pas suivant, il ne revient pas.
    const same = play([...sudo("sudo -l"), `pkill -f miniatures.sh; sudo rm ${CRON}`, "ps aux"]);
    expect(hogPids(same)).toEqual([]);
    expect(done(same)).toEqual(["arreter", "retirer", "definitif"]);
    expect(green(same)).toBe(true);
    same.execute(`submit ${FLAG}`);
    // Tué juste avant de retirer la tâche, cron n'a pas eu le temps de le relancer : il n'est jamais revenu.
    expect(same.events.some((e) => e.type === "process_respawned")).toBe(false);
    expect(same.pathsAchieved()).toEqual(["cron-d-abord"]);

    const loops = play(["kill $(pgrep -f miniatures.sh)", "kill -9 $(pgrep -f miniatures.sh)", "kill -15 $(pgrep -f miniatures.sh)"]);
    expect(loops.events.all().filter((e) => e.type === "process_killed")).toHaveLength(3);
    expect(loops.events.all().filter((e) => e.type === "process_respawned")).toHaveLength(2);
    expect(hogPids(loops)).toHaveLength(1);
    expect(done(loops)).toEqual(["arreter"]);
  });

  it("les fausses bonnes idées restent au rouge : kill -STOP, tâche remise dans sa crontab, tuer sans retirer", () => {
    // Suspendu, pas arrêté : il existe toujours.
    const stop = play([...sudo(`sudo rm ${CRON}`), "kill -STOP $(pgrep -f miniatures.sh)"]);
    expect(stop.execute("ps aux | grep miniatures.sh | grep -v grep").stdout).toMatch(/ T +/);
    expect(done(stop)).toEqual(["retirer"]);
    expect(page(stop)).toContain("[CRITIQUE] processeur");

    // Tâche recopiée dans sa propre crontab : la page la voit, l'objectif revient en arrière.
    const copy = play([`grep miniatures ${CRON} | cut -d' ' -f1-5,7- > tache.txt`, ...sudo(`sudo rm ${CRON}`), "pkill -f miniatures.sh"]);
    expect(done(copy)).toEqual(["arreter", "trouver", "retirer", "definitif"]);
    copy.execute("crontab tache.txt");
    expect(copy.execute("crontab -l").stdout).toContain("/opt/miniatures/miniatures.sh");
    // Tué pendant que la tâche n'existait plus, il revient dès qu'une crontab le relance de nouveau.
    expect(hogPids(copy)).toHaveLength(1);
    expect(done(copy)).toEqual(["arreter", "trouver"]);
    let p = copy.execute(`pkill -f miniatures.sh; ${PAGE}`).stdout;
    expect(p).toContain("le processus est arrêté, mais une tâche de cron le relancera dans la minute");
    expect(p).toContain("relancé par : /var/spool/cron/crontabs/recrue");
    expect(p).not.toContain("CYBERLAB{");
    copy.execute("echo une minute plus tard");
    expect(hogPids(copy)).toHaveLength(1);
    // Crontab retirée, processus arrêté : tout redevient vert.
    copy.execute("crontab -r");
    copy.execute("pkill -f miniatures.sh");
    expect(done(copy)).toEqual(["arreter", "trouver", "retirer", "definitif"]);
    expect(green(copy)).toBe(true);
    // Une ligne commentée, ou un réglage (NOM=valeur) qui cite le script, ne relance rien : ni pour le moteur, ni
    // pour la supervision, ni pour les objectifs (une seule règle, cronLineRuns).
    for (const line of ["# * * * * * /opt/miniatures/miniatures.sh", "X=/opt/miniatures/miniatures.sh"]) {
      copy.execute(`echo '${line}' | crontab -`);
      expect(copy.execute("crontab -l").stdout).toContain(line);
      copy.execute("echo une minute plus tard");
      expect(hogPids(copy), line).toEqual([]);
      expect(done(copy), line).toEqual(["arreter", "trouver", "retirer", "definitif"]);
      expect(green(copy), line).toBe(true);
    }
    // Remise en vraie tâche : relancé, la page et les objectifs reviennent en arrière ensemble.
    copy.execute("echo '* * * * * /opt/miniatures/miniatures.sh' | crontab -");
    copy.execute("echo une minute plus tard");
    expect(hogPids(copy)).toHaveLength(1);
    expect(page(copy)).toContain("[CRITIQUE] processeur");
    expect(done(copy)).toEqual(["arreter", "trouver"]);

    // Tué sans retirer la tâche : il revient à chaque fois, la page reste rouge.
    const kill = play(["pkill -f miniatures.sh", "pkill -f miniatures.sh", "pkill -f miniatures.sh"]);
    expect(hogPids(kill)).toHaveLength(1);
    p = page(kill);
    expect(p).toContain("[CRITIQUE] processeur");
    expect(done(kill)).toEqual(["arreter"]);
  });

  it("défense en profondeur : cron arrêté, service de rendu arrêté, système modifié : la page reste au rouge", () => {
    const run = play([...sudo(`sudo rm ${CRON}`), "pkill -f miniatures.sh"]);
    expect(green(run)).toBe(true);
    const host = run.session.world.attacker;
    host.system!.units.cron = { ...host.system!.units.cron, state: "inactive" };
    let p = page(run);
    expect(p).toContain("[CRITIQUE] service cron");
    expect(p).toContain("arrêté : la sauvegarde de cette nuit ne partira pas");
    expect(p).not.toContain("CYBERLAB{");
    host.system!.units.cron = { ...host.system!.units.cron, state: "active" };
    host.system!.units.rendu = { ...host.system!.units.rendu, state: "failed" };
    expect(page(run)).toContain("[CRITIQUE] service rendu");
    host.system!.units.rendu = { ...host.system!.units.rendu, state: "active" };
    expect(green(run)).toBe(true);
    host.vfs.write("/etc/cron.d/sauvegarde", "# plus de sauvegarde\n");
    host.vfs.setAttrs("/etc/sudoers.d", { mode: 0o777 });
    p = page(run);
    expect(p).toContain("[CRITIQUE] intégrité du système");
    expect(p).toContain("/etc/cron.d/sauvegarde : contenu modifié ou supprimé depuis l'installation");
    expect(p).toContain("changés depuis l'installation : /etc/sudoers.d");
    expect(p).not.toContain("CYBERLAB{");
  });

  it("refuse les mauvais codes ; un code donné sans avoir réglé le serveur ne compte aucun chemin", () => {
    const run = new MissionRun(def, { startedAt: START });
    for (const wrong of ["CYBERLAB{processeur_libre}", "CYBERLAB{PROCESSEUR_ENFIN_LIBRE}", "processeur_enfin_libre", "miniatures.sh"]) {
      expect(run.execute(`submit ${wrong}`).exitCode, wrong).toBe(1);
    }
    expect(run.phase()).toBe("attack");
    // Code connu d'avance (partie précédente) : capturé, mais le serveur n'est pas réglé.
    run.execute(`submit ${FLAG}`);
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual([]);
    expect(done(run)).toEqual(["flag"]);
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const run = play([PAGE, "pkill -f miniatures.sh", `cat ${CRON}`, ...sudo(`sudo rm ${CRON}`), "pkill -f miniatures.sh", "curl localhost:7070", `submit ${FLAG}`]);
    expect(run.progress()).toEqual({ done: 6, total: 6, captured: true });
    const restored = MissionRun.restore(def, run.actions(), { startedAt: START });
    expect(restored.progress()).toEqual({ done: 6, total: 6, captured: true });
    expect(restored.pathsAchieved()).toEqual(["tuer-d-abord"]);
    expect(restored.events.all()).toEqual(run.events.all());
  });
});
