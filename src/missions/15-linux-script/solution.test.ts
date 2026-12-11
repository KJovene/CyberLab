import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { getMission, missions } from "../index";
import { MACHINES, ONE_LINE_SCRIPT, REFERENCE_SCRIPT } from "./content";
import { reportIsCorrect, scriptPings } from "./world";

const def = getMission("linux-script")!;
const START = new Date("2026-12-10T09:00:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "borne-wifi-rdc";
const LOOP = "for m in $(cat machines.txt); do ping -c 1 $m > /dev/null || echo $m; done > rapport.txt";

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { startedAt: START });
  for (const l of lines) run.execute(l);
  return run;
}
/** Enregistrement d'un fichier de l'onglet Code (action file-write), comme l'interface le fait. */
function save(run: MissionRun, name: string, content: string) {
  expect(run.writeFile(name, content)).toMatchObject({ ok: true });
}
const report = (run: MissionRun) => run.session.world.attacker.vfs.read("/home/recrue/rapport.txt");

describe("Bases Linux 6 — automatiser", () => {
  it("est enregistrée dans le parcours Linux, ouverte, sans correction", () => {
    expect(def).toMatchObject({ order: 15, domain: "linux", difficulty: 2, xp: 150, scope: ["192.168.10.5"] });
    expect(def).not.toHaveProperty("requires");
    expect(def.correction).toBeUndefined();
    expect(missions.indexOf(def)).toBe(8);
    expect(def.paths.map((p) => p.id)).toEqual(["script", "boucle-invite"]);
    expect(def.objectives.map((o) => o.id)).toEqual(["liste", "ping", "script", "executable", "rapport", "flag"]);
  });

  // Les commandes des indices 3, tapées telles quelles, valident chaque objectif : src/missions/missions.test.ts.

  it("au départ : 20 machines, une seule muette ; rien sur le poste ne dit laquelle", () => {
    const run = new MissionRun(def, { startedAt: START });
    expect(run.execute("wc -l machines.txt").stdout).toBe("20 machines.txt\n");
    expect(run.execute("ls -A scripts").stdout).toBe("");
    for (const [name, ip] of MACHINES) {
      const r = run.execute(`ping -c 1 ${name}`);
      if (name === FLAG) expect(r).toMatchObject({ stdout: expect.stringContaining("100% packet loss"), exitCode: 1 });
      else expect(r).toMatchObject({ stdout: expect.stringContaining(`64 bytes from ${name} (${ip})`), exitCode: 0 });
    }
    // Le nom de la machine muette n'est écrit que dans les listes de toutes les machines.
    const vfs = run.session.world.attacker.vfs;
    const mentions = vfs.tree("/").filter((p) => vfs.lstat(p)?.kind === "file" && vfs.read(p).includes(FLAG));
    expect(mentions.sort()).toEqual(["/etc/hosts", "/home/recrue/machines.txt"]);
  });

  it("solution de référence (« script ») : écrit dans l'onglet Code, refusé sans x, chmod +x, lancé avec la liste", () => {
    const run = play(["cat ticket.txt", "cat machines.txt", "ping -c 1 poste-sophie", "echo $?"]);
    expect(done(run)).toEqual(["liste", "ping"]);
    save(run, "verif.sh", REFERENCE_SCRIPT);
    // Le monde relit le script à la fin de la commande suivante.
    expect(done(run)).toEqual(["liste", "ping"]);
    expect(run.execute("ls -l scripts").stdout).toMatch(/^total \d+\n-rw-r--r-- 1 recrue recrue \d+ .* verif\.sh\n$/);
    expect(done(run)).toEqual(["liste", "ping", "script"]);
    expect(run.execute("./scripts/verif.sh machines.txt")).toMatchObject({ stderr: "bash: ./scripts/verif.sh: Permission denied", exitCode: 126 });
    run.execute("chmod +x scripts/verif.sh");
    expect(done(run)).toEqual(["liste", "ping", "script", "executable"]);
    run.execute("cd scripts");
    expect(run.execute("./verif.sh ~/machines.txt")).toMatchObject({ stdout: "Vérification terminée : 1 machine(s) injoignable(s)\n", exitCode: 0 });
    expect(report(run)).toBe(`${FLAG}\n`);
    expect(done(run)).toEqual(["liste", "ping", "script", "executable", "rapport"]);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["script"]);
  });

  it("chemin « boucle à l'invite » : pas bloqué (capture et chemin), mais les objectifs du script restent à faire", () => {
    const run = play([LOOP]);
    expect(report(run)).toBe(`${FLAG}\n`);
    expect(done(run)).toEqual(["liste", "ping"]);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["boucle-invite"]);
    // Le script écrit ensuite donne le même rapport, réécrit à l'identique : l'objectif se coche, le chemin reste.
    save(run, "verif.sh", REFERENCE_SCRIPT);
    run.execute("bash scripts/verif.sh machines.txt");
    expect(done(run)).toEqual(["liste", "ping", "script", "rapport", "flag"]);
    expect(run.pathsAchieved()).toEqual(["boucle-invite"]);

    // Avant la réponse : boucle puis script ; le premier rapport fait à l'invite décide du chemin.
    const both = play([LOOP]);
    save(both, "verif.sh", REFERENCE_SCRIPT);
    both.execute("chmod u+x scripts/verif.sh");
    both.execute("scripts/verif.sh machines.txt");
    both.execute(`submit ${FLAG}`);
    expect(done(both)).toEqual(def.objectives.map((o) => o.id));
    expect(both.pathsAchieved()).toEqual(["boucle-invite"]);

    // Pings à la main, un par machine, puis le nom recopié : c'est aussi un rapport fait depuis l'invite.
    const hand = play([...MACHINES.map(([name]) => `ping -c 1 ${name}`), `echo ${FLAG} > rapport.txt`, `submit ${FLAG}`]);
    expect(hand.pathsAchieved()).toEqual(["boucle-invite"]);
  });

  it("robustesse : script qui écrit sur sa sortie (> ou | tee), source, script imbriqué, variantes du rapport", () => {
    const echoes = "#!/bin/bash\nfor m in $(cat $1); do\n  ping -c 1 $m > /dev/null || echo \"$m injoignable\"\ndone\n";
    const redirect = play([]);
    save(redirect, "liste.sh", echoes);
    redirect.execute("bash scripts/liste.sh machines.txt > rapport.txt");
    expect(report(redirect)).toBe(`${FLAG} injoignable\n`);
    // liste.sh n'est pas le verif.sh demandé : le rapport compte, pas l'objectif « script ».
    expect(done(redirect)).toEqual(["liste", "ping", "rapport"]);
    redirect.execute(`submit ${FLAG}`);
    expect(redirect.pathsAchieved()).toEqual(["script"]);

    const tee = play([]);
    save(tee, "liste.sh", echoes);
    tee.execute("chmod 755 scripts/liste.sh");
    tee.execute("./scripts/liste.sh machines.txt | tee rapport.txt");
    // Écrit par tee, une fois le script fini : le rapport vient de l'invite (le ticket demande que le script
    // l'écrive lui-même).
    expect(done(tee)).toEqual(["liste", "ping"]);
    tee.execute(`submit ${FLAG}`);
    expect(tee.pathsAchieved()).toEqual(["boucle-invite"]);

    const sourced = play([]);
    save(sourced, "verif.sh", REFERENCE_SCRIPT);
    sourced.execute("source scripts/verif.sh machines.txt");
    expect(done(sourced)).toContain("rapport");

    // Un script qui en lance un autre (le plus extérieur compte) ; un script écrit au terminal avec echo.
    const nested = play([`echo '${ONE_LINE_SCRIPT}' > scripts/coeur.sh`, "echo 'bash ~/scripts/coeur.sh $1' > scripts/verif.sh", "bash scripts/verif.sh machines.txt"]);
    expect(report(nested)).toBe(`${FLAG}\n`);
    // verif.sh ne lance pas ping lui-même : l'objectif « script » attend un verif.sh qui teste les machines.
    expect(done(nested)).toEqual(["liste", "ping", "rapport"]);
    expect(scriptPings(REFERENCE_SCRIPT)).toBe(true);
    expect(scriptPings(ONE_LINE_SCRIPT)).toBe(true);
    expect(scriptPings("#!/bin/bash\n# ping chaque machine\n")).toBe(false);
    expect(scriptPings("")).toBe(false);

    expect(reportIsCorrect("BORNE-WIFI-RDC\n")).toBe(true);
    expect(reportIsCorrect("Machines injoignables :\n- borne-wifi-rdc\n")).toBe(true);
    expect(reportIsCorrect("")).toBe(false);
    expect(reportIsCorrect("borne-wifi-rdc\nbox-internet\n")).toBe(false);
    expect(reportIsCorrect(MACHINES.map(([n]) => `${n} ${n === FLAG ? "KO" : "OK"}`).join("\n"))).toBe(false);
    expect(reportIsCorrect("borne-wifi-rdc2\n")).toBe(false);
  });

  it("les raccourcis ne comptent pas : nom deviné, script sans ping, rapport réécrit depuis l'invite après le script", () => {
    // Nom deviné, écrit à la main sans rien tester : la réponse n'est pas encore recevable.
    const guess = play([`echo ${FLAG} > rapport.txt`, `submit ${FLAG}`]);
    expect(guess.phase()).toBe("attack");
    expect(done(guess)).not.toContain("rapport");

    // Script qui écrit le nom sans tester les machines.
    const lazy = play([]);
    save(lazy, "verif.sh", `#!/bin/bash\necho ${FLAG} > ~/rapport.txt\n`);
    lazy.execute("bash scripts/verif.sh machines.txt");
    expect(done(lazy)).toEqual([]);
    lazy.execute(`submit ${FLAG}`);
    expect(lazy.phase()).toBe("attack");

    // Script faux (il écrit toutes les machines), puis rapport corrigé depuis l'invite : c'est l'invite qui l'a écrit.
    const fixed = play([]);
    save(fixed, "verif.sh", "#!/bin/bash\nfor m in $(cat $1); do ping -c 1 $m > /dev/null; echo $m; done > ~/rapport.txt\n");
    fixed.execute("bash scripts/verif.sh machines.txt; grep wifi-rdc rapport.txt > /tmp/r; cat /tmp/r > rapport.txt");
    expect(report(fixed)).toBe(`${FLAG}\n`);
    expect(done(fixed)).toEqual(["liste", "ping", "script"]);
    fixed.execute(`submit ${FLAG}`);
    expect(fixed.pathsAchieved()).toEqual(["boucle-invite"]);

    // Script qui ne teste qu'une partie des machines.
    const half = play(["head -10 machines.txt > moitie.txt", "tail -10 machines.txt > fin.txt"]);
    save(half, "verif.sh", REFERENCE_SCRIPT);
    half.execute("bash scripts/verif.sh fin.txt");
    expect(report(half)).toBe(`${FLAG}\n`);
    expect(done(half)).not.toContain("rapport");
  });

  it("raccourcis (revue) : nom tapé à la ligne suivante, nmap, touch, | sort ; refus identiques avant le rapport (P7-R31)", () => {
    const pinger = "#!/bin/bash\nfor m in $(cat $1); do ping -c 1 $m > /dev/null || echo $m; done\n";
    // Le script pingue tout et affiche le nom ; le joueur le tape à la ligne suivante : c'est l'invite qui l'a écrit.
    const next = play([]);
    save(next, "v.sh", pinger);
    next.execute("bash scripts/v.sh machines.txt");
    next.execute(`echo ${FLAG} > rapport.txt`);
    expect(done(next)).not.toContain("rapport");
    next.execute(`submit ${FLAG}`);
    expect(next.pathsAchieved()).toEqual(["boucle-invite"]);
    // Même ligne, après un « ; » : pareil.
    const semi = play([]);
    save(semi, "v.sh", pinger);
    semi.execute(`bash scripts/v.sh machines.txt; echo ${FLAG} > rapport.txt`);
    expect(done(semi)).not.toContain("rapport");
    // La sortie du script triée par sort puis enregistrée : écrite par sort, pas par le script.
    const sorted = play([]);
    save(sorted, "v.sh", pinger);
    sorted.execute("bash scripts/v.sh machines.txt | sort > rapport.txt");
    expect(done(sorted)).not.toContain("rapport");

    // nmap -sn n'envoie pas de ping machine par machine : un script qui s'en sert et recopie le nom ne compte pas.
    const nmap = play([]);
    save(nmap, "verif.sh", `#!/bin/bash\nnmap -sn 192.168.10.0/24 > /dev/null\necho ${FLAG} > ~/rapport.txt\n`);
    nmap.execute("bash scripts/verif.sh");
    expect(done(nmap)).toEqual([]);
    expect(nmap.execute(`submit ${FLAG}`).stderr).toContain("Sophie attend d'abord ~/rapport.txt");

    // Un fichier vide (touch) n'est pas le script.
    const touch = play(["touch scripts/verif.sh", "chmod +x scripts/verif.sh"]);
    expect(done(touch)).toEqual(["executable"]);

    // Avant tout rapport juste qui a fait le travail : même réponse pour une bonne et une mauvaise machine.
    const guess = play([]);
    const gate = guess.execute("submit box-internet");
    expect(gate).toMatchObject({ stdout: "", exitCode: 1 });
    expect(guess.execute(`submit ${FLAG}`)).toEqual(gate);
    guess.execute("for m in $(cat machines.txt); do submit $m; done");
    guess.execute(`echo ${FLAG} > rapport.txt`);
    expect(guess.execute(`submit ${FLAG}`)).toEqual(gate);
    expect(guess.phase()).toBe("attack");
    expect(guess.events.all().some((e) => e.type === "flag_submitted")).toBe(false);
  });

  it("P7-R33 : un nom ajouté après le script, ou déjà là, n'est pas un rapport du script (quatre variantes de la revue)", () => {
    const pinger = "#!/bin/bash\nfor m in $(cat $1); do ping -c 1 $m > /dev/null; done\n";
    const variants: string[][] = [
      // Fichier créé d'avance, script qui ne fait que pinguer, nom ajouté à la ligne suivante.
      ["touch rapport.txt; bash scripts/p.sh machines.txt", `echo ${FLAG} >> rapport.txt`],
      // Sortie (vide) du script redirigée, nom ajouté juste après sur la même ligne.
      [`bash scripts/p.sh machines.txt > rapport.txt; echo ${FLAG} >> rapport.txt`],
      // Nom écrit d'avance, puis sortie du script ajoutée par tee -a.
      [`echo ${FLAG} > rapport.txt`, "bash scripts/p.sh machines.txt | tee -a rapport.txt"],
      // Nom écrit d'avance, puis touch au bout du tube.
      [`echo ${FLAG} > rapport.txt`, "bash scripts/p.sh machines.txt | touch rapport.txt"],
    ];
    for (const lines of variants) {
      const run = play([]);
      save(run, "p.sh", pinger);
      for (const l of lines) run.execute(l);
      expect(report(run), lines.join(" / ")).toContain(FLAG);
      expect(done(run), lines.join(" / ")).not.toContain("rapport");
      expect(run.events.some((e) => e.type === "file_matched" && e.check === "rapport-script"), lines.join(" / ")).toBe(false);
      run.execute(`submit ${FLAG}`);
      // Au mieux un rapport fait à l'invite (nom réécrit après les pings) ; jamais le chemin « script ».
      expect(run.pathsAchieved(), lines.join(" / ")).not.toContain("script");
    }
    // Un script qui ajoute lui-même le bon nom à un fichier déjà commencé : c'est bien lui qui l'a écrit.
    const append = play(["echo 'Rapport du matin :' > rapport.txt"]);
    save(append, "a.sh", "#!/bin/bash\nfor m in $(cat $1); do ping -c 1 $m > /dev/null || echo $m >> ~/rapport.txt; done\n");
    append.execute("bash scripts/a.sh machines.txt");
    expect(done(append)).toContain("rapport");
    // Mais un script qui pingue puis ajoute une ligne quelconque à un nom tapé d'avance, non.
    const tail = play([`echo ${FLAG} > rapport.txt`]);
    save(tail, "t.sh", `${pinger}echo fini >> ~/rapport.txt\ntouch ~/rapport.txt\n`);
    tail.execute("bash scripts/t.sh machines.txt");
    expect(done(tail)).not.toContain("rapport");
  });

  it("refuse les mauvaises réponses une fois le rapport fait", () => {
    const run = play([LOOP]);
    for (const wrong of ["borne-wifi", "BORNE-WIFI-RDC", "192.168.10.51", "borne-wifi-1er", "rapport.txt"]) {
      expect(run.execute(`submit ${wrong}`), wrong).toMatchObject({ stderr: "[-] Flag incorrect. Vérifie ce que tu as copié.", exitCode: 1 });
    }
    expect(run.phase()).toBe("attack");
  });

  it("progress() suit la solution et restore rejoue l'enregistrement de l'onglet Code", () => {
    const run = play(["cat machines.txt", "ping -c 1 poste-lea"]);
    save(run, "verif.sh", REFERENCE_SCRIPT);
    for (const l of ["chmod +x scripts/verif.sh", "scripts/verif.sh machines.txt", `submit ${FLAG}`]) run.execute(l);
    expect(run.progress()).toEqual({ done: 6, total: 6, captured: true });
    expect(run.actions()).toContainEqual({ type: "file-write", path: "verif.sh", content: REFERENCE_SCRIPT });
    const restored = MissionRun.restore(def, run.actions(), { startedAt: START });
    expect(restored.progress()).toEqual({ done: 6, total: 6, captured: true });
    expect(restored.pathsAchieved()).toEqual(["script"]);
    expect(restored.events.all()).toEqual(run.events.all());
  });
});
