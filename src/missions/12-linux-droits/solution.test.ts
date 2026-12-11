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
  });

  it("donne un guide et 3 indices non vides par objectif, le dernier étant une commande exacte", () => {
    expect(def.objectives.map((o) => o.id)).toEqual(["supervision", "secrets", "script", "verifier", "flag"]);
    for (const o of def.objectives) {
      expect(o.guide?.trim()).toBeTruthy();
      expect(o.hints).toHaveLength(3);
      for (const h of o.hints) expect(h.trim()).not.toBe("");
      expect(o.hints[2]).toMatch(/^Tape exactement : /);
    }
  });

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
    expect(p).toContain(`[CRITIQUE] ${SCRIPT}`);
    expect(p).toContain("modifiable par tous les comptes du serveur (-rwxrwxrwx root root)");
    expect(p).toContain("[OK]       service appli");
    expect(p).toContain("État : 2 alertes critiques.");
    expect(p).not.toContain("CYBERLAB{");
    expect(allFiles(run).some((c) => c.includes(FLAG))).toBe(false);
    expect(done(run)).toEqual(["supervision"]);
    // Le service tourne sur le serveur, et le joueur n'est pas root.
    expect(run.execute("systemctl status supervision").stdout).toContain("Active: active (running)");
    expect(run.execute(`chmod 600 ${SECRETS}`).stderr).toContain("Operation not permitted");
  });

  it("sudo -l montre la délégation : chmod, chown, chgrp en root, cat en appli", () => {
    const run = play(["sudo -l"]);
    const out = run.execute(PASSWORD).stdout;
    expect(out).toContain("(root) /usr/bin/chmod, /usr/bin/chown, /usr/bin/chgrp");
    expect(out).toContain("(appli) /usr/bin/cat");
    // Rien d'autre : pas de cat en root.
    expect(run.execute(`sudo cat ${SECRETS}`).exitCode).not.toBe(0);
  });

  it("les commandes des derniers indices, dans l'ordre, valident chaque objectif : chemin « propriétaire »", () => {
    // Commandes données par le texte de l'indice après « — puis », et le mot de passe demandé par sudo.
    const after: Record<string, string[]> = { secrets: [PASSWORD, `sudo chmod 600 ${SECRETS}`] };
    const run = new MissionRun(def, { clock });
    def.objectives.forEach((o, i) => {
      const line = o.hints[2].replace(/^Tape exactement : /, "").split(" — ")[0];
      expect(run.execute(line).exitCode, line).toBe(0);
      for (const a of after[o.id] ?? []) {
        expect(o.hints[2], a).toContain(a);
        expect(run.execute(a).exitCode, a).toBe(0);
      }
      expect(done(run), line).toEqual(def.objectives.slice(0, i + 1).map((x) => x.id));
    });
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["proprietaire"]);
  });

  it("solution de référence par le propriétaire : le code n'apparaît qu'une fois tout au vert", () => {
    const run = play([PAGE, ...sudo(`sudo chown appli ${SECRETS}`), `sudo chmod 600 ${SECRETS}`]);
    expect(done(run)).toEqual(["supervision", "secrets"]);
    let p = page(run);
    expect(p).toContain(`[OK]       ${SECRETS}`);
    expect(p).toContain("lisible par le service appli seulement (-rw------- appli lea)");
    expect(p).toContain("État : 1 alerte critique.");
    expect(p).not.toContain("CYBERLAB{");
    // Le joueur ne lit plus les secrets ; le service, si.
    expect(run.execute(`cat ${SECRETS}`).stderr).toContain("Permission denied");
    expect(run.execute(`sudo -u appli cat ${SECRETS}`).stdout).toContain("DB_PASSWORD=");
    expect(done(run)).toEqual(["supervision", "secrets", "verifier"]);

    run.execute(`sudo chmod 755 ${SCRIPT}`);
    p = page(run);
    expect(p).toContain("modifiable par root seulement, exécutable (-rwxr-xr-x root root)");
    expect(p).toContain("État : tous les contrôles sont au vert.");
    expect(green(run)).toBe(true);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["proprietaire"]);
  });

  it("chemin « groupe » : root:appli en 640, en se plaçant dans les dossiers (chemins relatifs, formes symboliques)", () => {
    const run = play([
      "cat ticket.txt",
      PAGE,
      "cd /srv/appli/config",
      ...sudo("sudo chown root:appli secrets.env"),
      "sudo chmod u=rw,g=r,o= secrets.env",
      "cd /opt/sauvegarde",
      "sudo chmod go-w sauvegarde.sh",
      `sudo -u appli cat ${SECRETS}`,
    ]);
    expect(done(run)).toEqual(["supervision", "secrets", "script", "verifier"]);
    expect(run.session.world.attacker.vfs.stat(SECRETS)).toMatchObject({ mode: 0o640 });
    expect(green(run)).toBe(true);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["groupe"]);
  });

  it("robustesse : chown appli:appli puis chmod o-r ; chgrp puis chown ; vérification avant fermeture non comptée", () => {
    // Vérifier avant de refermer ne compte pas : c'est la lecture après fermeture qui prouve que rien n'est cassé.
    const run = play([...sudo(`sudo -u appli cat ${SECRETS}`)]);
    expect(done(run)).toEqual([]);
    run.execute(`sudo chown appli:appli ${SECRETS}`);
    run.execute(`sudo chmod o-r ${SECRETS}`);
    run.execute(`sudo -u appli cat ${SECRETS}`);
    run.execute(`sudo chmod 0755 ${SCRIPT}`);
    expect(done(run)).toEqual(["secrets", "script", "verifier"]);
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

    // Groupe appli mais Léa toujours propriétaire : elle lit encore.
    const lea = play([...sudo(`sudo chgrp appli ${SECRETS}`), `sudo chmod 640 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`]);
    expect(page(lea)).toContain("lisible par lea (-rw-r----- lea appli)");

    // Groupe equipe : toute l'équipe lit les secrets.
    const team = play([...sudo(`sudo chown appli:equipe ${SECRETS}`), `sudo chmod 640 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`]);
    expect(page(team)).toContain("lisible par recrue, lea, marc (-rw-r----- appli equipe)");

    // Script : plus exécutable, donné à un autre compte, ou dossier ouvert à tous.
    const base = [...sudo(`sudo chown appli ${SECRETS}`), `sudo chmod 600 ${SECRETS}`];
    expect(page(play([...base, `sudo chmod 644 ${SCRIPT}`]))).toContain("n'est plus exécutable : la sauvegarde de cette nuit échouera");
    p = page(play([...base, `sudo chown recrue ${SCRIPT}`, `sudo chmod 755 ${SCRIPT}`]));
    expect(p).toContain("appartient à recrue au lieu de root");
    expect(p).toContain("modifiable par recrue (-rwxr-xr-x recrue root)");
    expect(page(play([...base, `sudo chmod 755 ${SCRIPT}`, "sudo chmod 777 /opt/sauvegarde"]))).toContain("son dossier /opt/sauvegarde est modifiable par tous les comptes du serveur");
    // Secrets refermés à tous, même au service.
    expect(page(play([...sudo(`sudo chmod 000 ${SECRETS}`), `sudo chmod 755 ${SCRIPT}`]))).toContain("ne peut plus lire /srv/appli/config/secrets.env : la facturation est en panne");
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
    const run = play([PAGE, ...sudo(`sudo chown appli ${SECRETS}`), `sudo chmod 600 ${SECRETS}`, `sudo chmod 755 ${SCRIPT}`, `sudo -u appli cat ${SECRETS}`, `submit ${FLAG}`]);
    expect(run.progress()).toEqual({ done: 5, total: 5, captured: true });
    const restored = MissionRun.restore(def, run.actions(), { clock });
    expect(restored.progress()).toEqual({ done: 5, total: 5, captured: true });
    expect(restored.pathsAchieved()).toEqual(["proprietaire"]);
  });
});
