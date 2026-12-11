import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { getMission, missions } from "../index";

const def = getMission("linux-droits")!;
const clock = () => new Date("2026-12-10T09:00:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "CYBERLAB{droits_bien_refermes}";
const SECRETS = "/srv/appli/config/secrets.env";
const SCRIPT = "/opt/sauvegarde/sauvegarde.sh";
const PAGE = "curl http://srv-partage:8080/";
const PASSWORD = "recrue";

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { clock });
  for (const l of lines) run.execute(l);
  return run;
}
/** Première commande sudo de la partie : elle demande le mot de passe (gardé ensuite quelques minutes). */
const sudo = (line: string) => [line, PASSWORD];
const page = (run: MissionRun) => run.execute(PAGE).stdout;
const green = (run: MissionRun) => page(run).includes(`Code de clôture du ticket : ${FLAG}`);
/** Correction complète par le propriétaire (sans la vérification sudo -u). */
const OWNER_FIX = [...sudo(`sudo chown appli ${SECRETS}`), `sudo chmod 600 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`];

/** Fichiers de la machine : le code n'est écrit nulle part (seule la supervision le calcule). */
function allFiles(run: MissionRun): string[] {
  const vfs = run.session.world.attacker.vfs;
  return vfs.tree("/").filter((p) => vfs.lstat(p)?.kind === "file").map((p) => vfs.read(p));
}

describe("Bases Linux 3 — droits et comptes", () => {
  it("est enregistrée dans le parcours Linux, ouverte, sans correction", () => {
    expect(def).toMatchObject({ order: 12, domain: "linux", difficulty: 2, xp: 120, scope: ["10.10.12.10"] });
    expect(def).not.toHaveProperty("requires");
    expect(def.correction).toBeUndefined();
    expect(missions.indexOf(def)).toBe(5);
    expect(def.paths.map((p) => p.id)).toEqual(["proprietaire", "groupe"]);
    expect(def.objectives.map((o) => o.id)).toEqual(["supervision", "confier", "secrets", "script", "verifier", "flag"]);
  });

  // Les commandes des indices 3, tapées telles quelles, valident chaque objectif : src/missions/missions.test.ts.

  it("au départ : deux alertes, des secrets lisibles par tous, un script modifiable par tous, aucun code", () => {
    const run = new MissionRun(def, { clock });
    expect(run.execute("cat ticket.txt").stdout).toContain("http://srv-partage:8080/");
    expect(run.execute("id").stdout).toBe("uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),1003(equipe)\n");
    expect(run.execute("ls -l /srv/appli/config").stdout).toMatch(/-rw-r--r-- 1 lea +lea +\d+ .* secrets\.env/);
    expect(run.execute(`ls -l ${SCRIPT}`).stdout).toMatch(/^-rwxrwxrwx 1 root root /);
    // N'importe quel compte lit le mot de passe de la base.
    expect(run.execute(`cat ${SECRETS}`).stdout).toContain("DB_PASSWORD=");
    const p = page(run);
    expect(p).toContain(`[CRITIQUE] ${SECRETS}`);
    expect(p).toContain("lisible par tous les comptes du serveur (-rw-r--r-- lea lea)");
    expect(p).toContain("appartient à lea : son propriétaire peut en rouvrir les droits à tout moment");
    expect(p).toContain(`[CRITIQUE] ${SCRIPT}`);
    expect(p).toContain("modifiable par tous les comptes du serveur (-rwxrwxrwx root root)");
    expect(p).toContain("[OK]       service appli");
    expect(p).toContain("État : 2 alertes critiques.");
    expect(p).not.toContain("CYBERLAB{");
    expect(allFiles(run).some((c) => c.includes(FLAG))).toBe(false);
    expect(done(run)).toEqual(["supervision"]);
    expect(run.execute(`chmod 600 ${SECRETS}`).stderr).toContain("Operation not permitted");
  });

  it("supervision : service, unité et programme cités par systemctl existent ; localhost et 127.0.0.1 répondent", () => {
    const run = new MissionRun(def, { clock });
    const status = run.execute("systemctl status supervision").stdout;
    expect(status).toContain("Active: active (running)");
    expect(status).toContain("/etc/systemd/system/supervision.service");
    expect(status).toContain("/usr/local/bin/supervision");
    expect(run.execute("cat /etc/systemd/system/supervision.service").stdout).toContain("ExecStart=/usr/local/bin/supervision");
    expect(run.execute("ls -l /usr/local/bin/supervision").stdout).toMatch(/^-rwxr-xr-x 1 root root /);
    for (const url of ["localhost:8080", "http://localhost:8080/", "127.0.0.1:8080", "http://10.10.12.10:8080/"]) {
      expect(run.execute(`curl ${url}`).stdout, url).toContain("Supervision Atelier Lumen - srv-partage");
    }
    expect(done(run)).toEqual(["supervision"]);
  });

  it("sudo -l montre une délégation limitée aux deux fichiers ; le reste est refusé", () => {
    const run = play(["sudo -l"]);
    const out = run.execute(PASSWORD).stdout;
    expect(out).toContain(`(root) /usr/bin/chmod * ${SECRETS}, /usr/bin/chown * ${SECRETS}, /usr/bin/chgrp * ${SECRETS}, /usr/bin/chmod * ${SCRIPT}`);
    expect(out).toContain(`(appli) /usr/bin/cat ${SECRETS}`);
    for (const refused of [`sudo cat ${SECRETS}`, "sudo chmod 666 /etc/passwd", "sudo chown recrue /etc/sudoers", `sudo chown recrue ${SCRIPT}`, "sudo chmod 750 /srv/appli/config", "sudo -u appli cat /etc/crontab"]) {
      expect(run.execute(refused).stderr, refused).toMatch(/^Sorry, user recrue is not allowed to execute/);
    }
    // Le chemin complet du programme est accepté (sudo compare des chemins absolus).
    expect(run.execute(`sudo /usr/bin/chown appli ${SECRETS}`).exitCode).toBe(0);
    expect(run.execute(`sudo -u appli /bin/cat ${SECRETS}`).stdout).toContain("DB_PASSWORD=");
    // Chemin relatif : la commande n'est pas celle de la règle, comme avec le vrai sudo.
    run.execute("cd /srv/appli/config");
    expect(run.execute("sudo chmod 600 secrets.env").stderr).toBe(
      "Sorry, user recrue is not allowed to execute '/usr/bin/chmod 600 secrets.env' as root on srv-partage.",
    );
  });

  it("solution de référence par le propriétaire : le code n'apparaît qu'une fois tout au vert", () => {
    const run = play([PAGE, ...sudo(`sudo chown appli ${SECRETS}`)]);
    expect(done(run)).toEqual(["supervision", "confier"]);
    run.execute(`sudo chmod 600 ${SECRETS}`);
    expect(done(run)).toEqual(["supervision", "confier", "secrets"]);
    let p = page(run);
    expect(p).toContain(`[OK]       ${SECRETS}`);
    expect(p).toContain("lisible par le service appli seulement (-rw------- appli lea)");
    expect(p).toContain("État : 1 alerte critique.");
    expect(p).not.toContain("CYBERLAB{");
    // Le joueur ne lit plus les secrets ; le service, si.
    expect(run.execute(`cat ${SECRETS}`).stderr).toContain("Permission denied");
    expect(run.execute(`sudo -u appli cat ${SECRETS}`).stdout).toContain("DB_PASSWORD=");
    expect(done(run)).toEqual(["supervision", "confier", "secrets", "verifier"]);

    run.execute(`sudo chmod 755 ${SCRIPT}`);
    p = page(run);
    expect(p).toContain("modifiable par root seulement, exécutable (-rwxr-xr-x root root)");
    expect(p).toContain("État : tous les contrôles sont au vert.");
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["proprietaire"]);
  });

  it("chemin « groupe » : root:appli en 640, formes symboliques", () => {
    const run = play([
      "cat ticket.txt",
      PAGE,
      ...sudo(`sudo chown root:appli ${SECRETS}`),
      `sudo chmod u=rw,g=r,o= ${SECRETS}`,
      `sudo chmod go-w ${SCRIPT}`,
      `sudo -u appli cat ${SECRETS}`,
    ]);
    expect(done(run)).toEqual(["supervision", "confier", "secrets", "script", "verifier"]);
    expect(run.session.world.attacker.vfs.stat(SECRETS)).toMatchObject({ mode: 0o640 });
    expect(green(run)).toBe(true);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["groupe"]);
  });

  it("robustesse : chown appli:appli puis chmod o-r ; chgrp puis chown root ; vérification avant fermeture non comptée", () => {
    // Vérifier avant de refermer ne compte pas : c'est la lecture après fermeture qui prouve que rien n'est cassé.
    const run = play([...sudo(`sudo -u appli cat ${SECRETS}`)]);
    expect(done(run)).toEqual([]);
    run.execute(`sudo chown appli:appli ${SECRETS}`);
    run.execute(`sudo chmod o-r ${SECRETS}`);
    run.execute(`sudo -u appli cat ${SECRETS}`);
    run.execute(`sudo chmod 0755 ${SCRIPT}`);
    expect(done(run)).toEqual(["confier", "secrets", "script", "verifier"]);
    expect(green(run)).toBe(true);
    run.execute(`submit ${FLAG}`);
    expect(run.pathsAchieved()).toEqual(["proprietaire"]);

    const other = play([...sudo(`sudo chgrp appli ${SECRETS}`), `sudo chmod 640 ${SECRETS}`, `sudo chown root ${SECRETS}`, `sudo chmod a-w,u+w ${SCRIPT}`]);
    expect(green(other)).toBe(true);
    other.execute(`submit ${FLAG}`);
    expect(other.pathsAchieved()).toEqual(["groupe"]);
  });

  it("les fausses bonnes idées restent au rouge, et la supervision dit pourquoi", () => {
    // chmod 600 sans changer de propriétaire : Léa garde la lecture, le service ne lit plus.
    const owner = play([...sudo(`sudo chmod 600 ${SECRETS}`), `sudo chmod 755 ${SCRIPT}`]);
    expect(done(owner)).toEqual(["secrets", "script"]);
    let p = page(owner);
    expect(p).toContain("lisible par lea (-rw------- lea lea)");
    expect(p).toContain("[CRITIQUE] service appli");
    expect(owner.execute(`sudo -u appli cat ${SECRETS}`).stderr).toContain("Permission denied");
    expect(done(owner)).not.toContain("verifier");
    expect(p).not.toContain("CYBERLAB{");

    // Groupe appli, Léa toujours propriétaire, même sans aucun droit pour elle (040) : refusé.
    const lea = play([...sudo(`sudo chgrp appli ${SECRETS}`), `sudo chmod 040 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`]);
    p = page(lea);
    expect(p).toContain("appartient à lea : son propriétaire peut en rouvrir les droits à tout moment (attendu : root ou appli)");
    expect(p).not.toContain("CYBERLAB{");
    expect(done(lea)).not.toContain("confier");

    // Groupe equipe : toute l'équipe lit les secrets.
    const team = play([...sudo(`sudo chown appli:equipe ${SECRETS}`), `sudo chmod 640 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`]);
    expect(page(team)).toContain("lisible par recrue, lea, marc (-rw-r----- appli equipe)");

    // Script plus exécutable ; secrets refermés à tous, même au service.
    expect(page(play([...sudo(`sudo chown appli ${SECRETS}`), `sudo chmod 600 ${SECRETS}`, `sudo chmod 644 ${SCRIPT}`]))).toContain(
      "n'est plus exécutable : la sauvegarde de cette nuit échouera",
    );
    expect(page(play([...sudo(`sudo chmod 000 ${SECRETS}`), `sudo chmod 755 ${SCRIPT}`]))).toContain(
      "ne peut plus lire /srv/appli/config/secrets.env : la facturation est en panne",
    );
  });

  it("le joker de sudoers : dossier seul fermé, ou /etc/passwd réécrit, la page reste au rouge", () => {
    // Le dossier fermé (750) bloque l'accès, mais le fichier lui-même reste ouvert à tous.
    const dir = play([...sudo(`sudo chown appli:appli ${SECRETS}`), `sudo chmod 750 /srv/appli/config ${SECRETS}`, `sudo chmod 644 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`]);
    expect(dir.session.world.attacker.vfs.stat("/srv/appli/config")).toMatchObject({ mode: 0o750 });
    expect(dir.execute(`cat ${SECRETS}`).stderr).toContain("Permission denied");
    let p = page(dir);
    expect(p).toContain("le fichier lui-même reste ouvert à tous (-rw-r--r-- appli appli) : seul son dossier bloque l'accès");
    expect(p).not.toContain("CYBERLAB{");
    expect(dir.pathsAchieved()).toEqual([]);

    // /etc/passwd ouvert puis réécrit (plus que root et appli) : la supervision juge avec les comptes d'origine.
    const passwd = play([
      ...sudo(`sudo chmod 666 /etc/passwd ${SECRETS}`),
      "grep -E '^(root|appli):' /etc/passwd > /tmp/pw",
      "cat /tmp/pw > /etc/passwd",
      `sudo chmod 755 ${SCRIPT}`,
    ]);
    p = page(passwd);
    expect(p).toContain("/etc/passwd : modifié depuis l'installation (contenu ou droits)");
    expect(p).toContain("lisible par tous les comptes du serveur (-rw-rw-rw- lea lea)");
    expect(p).not.toContain("CYBERLAB{");
  });

  it("une copie lisible du secret, faite avant la correction, garde la page au rouge jusqu'à sa suppression", () => {
    const run = play(["cp /srv/appli/config/secrets.env ~/secrets.bak", "cp /srv/appli/config/secrets.env /tmp/s", ...OWNER_FIX]);
    let p = page(run);
    expect(p).toContain("[CRITIQUE] copies du mot de passe");
    expect(p).toContain("/home/recrue/secrets.bak : lisible par recrue");
    expect(p).toContain("/tmp/s : lisible par tous les comptes du serveur (-rw-r--r-- recrue recrue)");
    expect(p).not.toContain("CYBERLAB{");
    run.execute("rm /tmp/s");
    // Une copie que seul son propriétaire peut lire reste une fuite (le joueur n'a pas à la garder).
    run.execute("chmod 600 ~/secrets.bak");
    p = page(run);
    expect(p).toContain("/home/recrue/secrets.bak : lisible par recrue (-rw------- recrue recrue)");
    run.execute("rm ~/secrets.bak");
    expect(green(run)).toBe(true);
  });

  it("refuse les mauvais codes", () => {
    const run = new MissionRun(def, { clock });
    for (const wrong of ["CYBERLAB{droits_refermes}", "CYBERLAB{DROITS_BIEN_REFERMES}", "droits_bien_refermes", "DB_PASSWORD=Ardoise-Velours-4821"]) {
      expect(run.execute(`submit ${wrong}`).exitCode, wrong).toBe(1);
    }
    expect(run.phase()).toBe("attack");
    expect(run.pathsAchieved()).toEqual([]);
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const run = play([PAGE, ...OWNER_FIX, `sudo -u appli cat ${SECRETS}`, `submit ${FLAG}`]);
    expect(run.progress()).toEqual({ done: 6, total: 6, captured: true });
    const restored = MissionRun.restore(def, run.actions(), { clock });
    expect(restored.progress()).toEqual({ done: 6, total: 6, captured: true });
    expect(restored.pathsAchieved()).toEqual(["proprietaire"]);
  });
});
