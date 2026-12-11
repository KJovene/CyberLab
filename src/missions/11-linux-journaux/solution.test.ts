import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { MAX_FILE_SIZE } from "../../engine/world/vfs";
import { getMission, missions } from "../index";

const def = getMission("linux-journaux")!;
const clock = () => new Date("2026-12-10T09:00:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const IP = "198.51.100.73";
const LOG = "/var/log/auth.log";
const RANKING = `grep "Failed password" ${LOG} | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn | head -5`;

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { clock });
  for (const l of lines) run.execute(l);
  return run;
}
const lines = (run: MissionRun, line: string) => {
  const r = run.execute(line);
  expect(r.stderr ?? "", line).toBe("");
  return r.stdout.split("\n").filter(Boolean);
};

/** Fichiers d'une machine (chemin → contenu), parcourus sans récursion. */
function allFiles(run: MissionRun): Record<string, string> {
  const vfs = run.session.world.attacker.vfs;
  const out: Record<string, string> = {};
  for (const path of vfs.tree("/")) if (vfs.lstat(path)?.kind === "file") out[path] = vfs.read(path);
  return out;
}

describe("Bases Linux 2 — les journaux du serveur", () => {
  it("est enregistrée dans le parcours Linux, ouverte, sans correction", () => {
    expect(def).toMatchObject({ order: 11, domain: "linux", difficulty: 2, xp: 100, scope: ["10.10.11.10"], flag: IP });
    expect(def).not.toHaveProperty("requires");
    expect(def.correction).toBeUndefined();
    expect(missions.indexOf(def)).toBe(4);
    expect(def.paths.map((p) => p.id)).toEqual(["tube-direct", "fichier-intermediaire"]);
  });

  it("donne un guide et 3 indices non vides par objectif, le dernier étant une commande exacte", () => {
    expect(def.objectives.map((o) => o.id)).toEqual(["lire-ticket", "ouvrir-journal", "classement", "inventaire", "flag"]);
    for (const o of def.objectives) {
      expect(o.guide?.trim()).toBeTruthy();
      expect(o.hints).toHaveLength(3);
      for (const h of o.hints) expect(h.trim()).not.toBe("");
      expect(o.hints[2]).toMatch(/^Tape exactement : /);
    }
  });

  it("un journal réaliste : 1 000 à 3 000 lignes, sous la taille maximale d'un fichier, lisible grâce au groupe adm", () => {
    const run = new MissionRun(def, { clock });
    const log = allFiles(run)[LOG];
    const n = log.split("\n").length - 1;
    expect(n).toBeGreaterThanOrEqual(1000);
    expect(n).toBeLessThanOrEqual(3000);
    expect(new TextEncoder().encode(log).length).toBeLessThan(MAX_FILE_SIZE);
    expect(lines(run, `wc -l ${LOG}`)).toEqual([`${n} ${LOG}`]);
    expect(lines(run, "id")).toEqual(["uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),4(adm)"]);
    expect(lines(run, `ls -l ${LOG}`)[0]).toMatch(/^-rw-r----- 1 root adm \d+ /);
    // Chaque ligne est datée des 24 heures qui précèdent la partie (format syslog), sur srv-web.
    expect(log.split("\n")[0]).toMatch(/^Dec  9 \d{2}:\d{2}:\d{2} srv-web /);
  });

  it("la réponse ne se devine pas : l'adresse n'apparaît que dans auth.log", () => {
    const files = allFiles(new MissionRun(def, { clock }));
    expect(Object.entries(files).filter(([, c]) => c.includes(IP)).map(([p]) => p)).toEqual([LOG]);
    expect(def.objectives.flatMap((o) => [o.guide ?? "", o.hints[0], o.hints[1]]).some((t) => t.includes(IP))).toBe(false);
    expect(def.briefing).not.toContain(IP);
  });

  it("toutes les façons raisonnables de compter donnent la même adresse en tête, nettement", () => {
    const run = new MissionRun(def, { clock });
    const top = (cmd: string) => lines(run, cmd).map((l) => l.trim().split(/\s+/));
    // awk compté depuis la fin (« for root » et « for invalid user x » n'ont pas le même nombre de champs).
    const ranking = top(RANKING);
    expect(ranking.map(([, ip]) => ip)).toEqual([IP, "203.0.113.18", "192.0.2.144", "203.0.113.205", "198.51.100.9"]);
    expect(ranking.map(([n]) => Number(n))).toEqual([112, 103, 96, 48, 30]);
    // grep -o puis cut ; awk et un tableau associatif ; les lignes pam « authentication failure ».
    expect(top(`grep "Failed password" ${LOG} | grep -oE "from [0-9.]+" | cut -d" " -f2 | sort | uniq -c | sort -rn | head -1`)).toEqual([["112", IP]]);
    expect(top(`awk '/Failed password/ {n[$(NF-3)]++} END {for (ip in n) print n[ip], ip}' ${LOG} | sort -rn | head -1`)).toEqual([["112", IP]]);
    expect(top(`grep "authentication failure" ${LOG} | grep -o "rhost=[0-9.]*" | sort | uniq -c | sort -rn | head -1`)).toEqual([["112", `rhost=${IP}`]]);
    // grep -c par adresse : sur les échecs, et même sur toutes les lignes de l'adresse.
    expect(lines(run, `grep "Failed password" ${LOG} | grep -c ${IP}`)).toEqual(["112"]);
    const all = (ip: string) => Number(lines(run, `grep -c "${ip} " ${LOG}`)[0]);
    expect(all(IP)).toBeGreaterThan(all("203.0.113.18"));
    expect(all("203.0.113.18")).toBeGreaterThan(all("192.0.2.144"));
    // Le poste de Marc s'est trompé deux fois : il est dans le classement, mais c'est une machine de l'atelier.
    expect(lines(run, `grep "Failed password" ${LOG} | grep -c 192.168.10.23`)).toEqual(["2"]);
    expect(lines(run, "grep 192.168.10.23 inventaire.txt")).toEqual(["192.168.10.23   poste-marc         Marc Rivière (architecte)"]);
    expect(run.execute(`grep ${IP} inventaire.txt`).exitCode).toBe(1);
  });

  // Les commandes des indices 3, tapées telles quelles, valident chaque objectif : src/missions/missions.test.ts.

  it("ordre naturel (ticket, inventaire, puis le journal) : l'étape suivante enseigne le comptage", () => {
    const run = play(["cat ticket.txt", "cat inventaire.txt", "tail -n 20 /var/log/auth.log"]);
    // L'inventaire lu avant le journal ne vérifie rien : il faut d'abord une adresse à vérifier.
    expect(done(run)).toEqual(["lire-ticket", "ouvrir-journal"]);
    const current = run.objectives().find((o) => o.current)!;
    expect(current.id).toBe("classement");
    expect(current.guide).toContain("uniq -c");
    expect(current.guide).toContain("> classement.txt");
  });

  it("solution de référence en un seul tube (et les autres commandes de l'enquête)", () => {
    const run = new MissionRun(def, { clock });
    expect(run.execute("cat ticket.txt").stdout).toContain("~/classement.txt");
    expect(lines(run, "ls /var/log")).toEqual(expect.arrayContaining(["auth.log", "nginx", "syslog"]));
    expect(run.execute(`head -n 3 ${LOG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(["lire-ticket", "ouvrir-journal"]);
    expect(lines(run, `grep -c "Failed password" ${LOG}`)).toEqual(["427"]);
    expect(lines(run, RANKING)[0].trim()).toBe(`112 ${IP}`);
    // Afficher le classement ne suffit pas : Sophie attend le fichier.
    expect(done(run)).toEqual(["lire-ticket", "ouvrir-journal"]);
    run.execute(`${RANKING} > classement.txt`);
    expect(done(run)).toEqual(["lire-ticket", "ouvrir-journal", "classement"]);
    expect(lines(run, "head -1 classement.txt")[0].trim()).toBe(`112 ${IP}`);
    expect(run.execute("cat inventaire.txt").stdout).not.toContain(IP);
    expect(run.execute(`submit ${IP}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["tube-direct"]);
    // Après la capture, le chemin ne change plus.
    run.execute(`grep "Failed password" ${LOG} > echecs.txt`);
    run.execute("cut -d' ' -f1 echecs.txt > classement.txt");
    expect(run.pathsAchieved()).toEqual(["tube-direct"]);
  });

  it("chemin « par étapes » : les échecs enregistrés dans un fichier, puis comptés avec cut", () => {
    const run = play([
      "cat ticket.txt",
      `grep "Failed password" ${LOG} > echecs.txt`,
      "wc -l echecs.txt",
      `grep -o "from [0-9.]*" echecs.txt | cut -d" " -f2 | sort | uniq -c | sort -rn > classement.txt`,
      "head -3 classement.txt",
      "grep 198.51.100.73 inventaire.txt",
    ]);
    expect(done(run)).toEqual(["lire-ticket", "ouvrir-journal", "classement", "inventaire"]);
    expect(run.execute(`submit ${IP}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["fichier-intermediaire"]);
    // Une copie du journal, analysée ensuite (redirection en tête de commande), est aussi un intermédiaire.
    const copy = play([`cp ${LOG} /tmp/auth.copie`, "awk '/Failed password/ {print $(NF-3)}' /tmp/auth.copie | sort | uniq -c | sort -rn > classement.txt", `submit ${IP}`]);
    expect(copy.pathsAchieved()).toEqual(["fichier-intermediaire"]);
    const redirect = play([`grep "Failed password" ${LOG} > /tmp/e.txt`, "awk '{print $(NF-3)}' /tmp/e.txt > /tmp/ips.txt", "sort /tmp/ips.txt | uniq -c | sort -rn > classement.txt", `submit ${IP}`]);
    expect(redirect.pathsAchieved()).toEqual(["fichier-intermediaire"]);
  });

  it("robustesse : tee, cd et chemins relatifs ; un fichier sans rapport ne compte pas", () => {
    const run = play([
      "less ticket.txt",
      `cd /var/log && grep -c "Failed password for root from ${IP}" auth.log`,
      `grep "Failed password" auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn | tee ~/classement.txt | head -1`,
      "cd && grep -n 203.0.113 inventaire.txt",
      `submit ${IP}`,
    ]);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["tube-direct"]);

    // Un fichier sans lien avec le journal, écrit puis relu, n'est ni un classement ni un intermédiaire.
    const unrelated = play(["tail /var/log/auth.log", "cat ticket.txt", "echo note > n.txt", "cat n.txt", "echo 112 198.51.100.73 > classement.txt", `submit ${IP}`]);
    expect(done(unrelated)).not.toContain("classement");
    expect(unrelated.pathsAchieved()).toEqual([]);
  });

  it("le classement est jugé sur son contenu : fichiers vides, copies du journal ou tube inachevé restent à faire", () => {
    for (const exploit of [
      ["echo rien > classement.txt"],
      ["touch classement.txt"],
      [`cp ${LOG} classement.txt`],
      [`cat ${LOG} > classement.txt`],
      [`grep "Failed password" ${LOG} > echecs.txt`, "cp echecs.txt classement.txt"],
      // Tube inachevé : les adresses triées, mais pas comptées.
      [`grep "Failed password" ${LOG} | awk '{print $(NF-3)}' | sort > classement.txt`],
      // Compté, mais pas trié par nombre.
      [`grep "Failed password" ${LOG} | awk '{print $(NF-3)}' | sort | uniq -c > classement.txt`],
      // Recopié à la main, incomplet.
      [`echo "112 ${IP}" > classement.txt`],
    ]) {
      const run = play(["cat ticket.txt", `tail ${LOG}`, ...exploit, "cat inventaire.txt", `submit ${IP}`]);
      expect(done(run), exploit.join(" ; ")).not.toContain("classement");
      expect(run.pathsAchieved(), exploit.join(" ; ")).toEqual([]);
    }
  });

  it("toute façon juste de classer valide l'objectif (awk, cut, sed, sort -k1,1nr, sort -nr), même réécrit plus tard", () => {
    for (const pipeline of [
      `grep "Failed password" ${LOG} | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn > classement.txt`,
      `grep "Failed password" ${LOG} | grep -oE "from [0-9.]+" | cut -d" " -f2 | sort | uniq -c | sort -nr > classement.txt`,
      `awk '/Failed password/ {print $(NF-3)}' ${LOG} | sort | uniq -c | sort -k1,1nr > classement.txt`,
      `grep "Failed password" ${LOG} | sed -E 's/.* from ([0-9.]+) port.*/\\1/' | sort | uniq -c | sort -rn | head -3 > classement.txt`,
    ]) {
      const run = play(["cat ticket.txt", pipeline]);
      expect(done(run), pipeline).toEqual(["lire-ticket", "ouvrir-journal", "classement"]);
    }
    // Validé une fois, il le reste ; la même commande répétée (événements fusionnés) est revérifiée.
    const run = play([`echo x > classement.txt`, `grep "Failed password" ${LOG} | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn > classement.txt`]);
    expect(done(run)).toContain("classement");
    run.execute("echo x > classement.txt");
    expect(done(run)).toContain("classement");
  });

  it("avant le classement, submit répond pareil à une bonne et à une mauvaise adresse, sans rien enregistrer (P7-R31)", () => {
    const run = new MissionRun(def, { clock });
    const gate = run.execute(`submit 203.0.113.18`);
    expect(gate).toMatchObject({ stdout: "", exitCode: 1 });
    expect(gate.stderr).toContain("Sophie attend d'abord ton classement dans ~/classement.txt");
    expect(run.execute(`submit ${IP}`)).toEqual(gate);
    // Toutes les adresses du journal essayées en boucle : rien n'est capturé.
    run.execute(`for ip in $(grep -oE '[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+' ${LOG} | sort -u); do submit $ip; done`);
    expect(run.phase()).toBe("attack");
    expect(run.events.all().some((e) => e.type === "flag_submitted")).toBe(false);
    // Un classement sans rapport avec le journal ne suffit pas non plus.
    run.execute("echo 112 198.51.100.73 > classement.txt");
    expect(run.execute(`submit ${IP}`)).toEqual(gate);
  });

  it("refuse les mauvaises réponses (deuxième du classement, poste de l'atelier, autre format)", () => {
    const run = play([`grep "Failed password" ${LOG} | awk '{print $(NF-3)}' | sort | uniq -c | sort -rn > classement.txt`]);
    for (const wrong of ["203.0.113.18", "192.0.2.144", "192.168.10.23", "198.51.100.7", "198.51.100.730", `CYBERLAB{${IP}}`, `112 ${IP}`]) {
      expect(run.execute(`submit ${wrong}`), wrong).toMatchObject({ stderr: "[-] Flag incorrect. Vérifie ce que tu as copié.", exitCode: 1 });
    }
    expect(run.phase()).toBe("attack");
    expect(run.execute(`submit ${IP}`).exitCode).toBe(0);
    expect(run.phase()).toBe("captured");
  });

  it("le journal ne dépend que de l'heure de début (dates), jamais de son contenu", () => {
    const other = new MissionRun(def, { clock: () => new Date("2031-03-04T17:22:09Z") });
    const strip = (s: string) => s.replace(/^[A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} /gm, "");
    expect(strip(allFiles(other)[LOG])).toBe(strip(allFiles(new MissionRun(def, { clock }))[LOG]));
    expect(lines(other, RANKING)[0].trim()).toBe(`112 ${IP}`);
  });
});
