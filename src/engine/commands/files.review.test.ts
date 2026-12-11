import { describe, expect, it } from "vitest";
import { MAX_LINE_WORK } from "../limits";
import { EVENT_LIMIT_MESSAGE, EventLog, MAX_COMMAND_RUN_EVENTS, MAX_EVENTS } from "../events/eventLog";
import { ShellSession } from "../shell/session";
import { createDefaultRegistry } from "./registry";
import { makeAccountsSession, makeSession, makeTestWorld } from "../testing/fixtures";
import { credFor } from "../world/users";
import { MAX_NODES } from "../world/vfs";
import { MAX_OUTPUT, STEPS_PER_WORK } from "./limits";
import { expectQuick } from "../testing/timing";

/** Revue de la Task 5 (fix round 1) : un test par point. */

const out = (s: ShellSession, line: string) => s.execute(line).stdout;
const H = "/home/recrue";
const fileEvents = (s: ShellSession, from = 0) =>
  s.events
    .all()
    .slice(from)
    .filter((e) => e.type === "file_created" || e.type === "file_modified" || e.type === "file_deleted" || e.type === "file_read")
    .map((e) => `${e.type.slice(5)} ${"path" in e ? e.path : ""}`);

describe("1. chaîne de 2000 dossiers : parcours borné par le travail de la ligne", () => {
  it("find, du, tree et rm -rf aboutissent dans le travail de la ligne (composants de chemin comptés)", () => {
    const s = makeAccountsSession();
    const vfs = s.world.attacker.vfs;
    const recrue = credFor(s.world.attacker, "recrue")!;
    let p = "/tmp/c";
    vfs.mkdir(p, { cred: recrue });
    for (let i = 0; i < 2000; i++) vfs.mkdir((p += "/n"), { cred: recrue });
    for (const line of ["find /tmp/c -name zz", "du -s /tmp/c", "tree /tmp/c", "rm -rf /tmp/c"]) {
      const steps = vfs.walkSteps();
      const t = performance.now();
      const r = s.execute(line);
      expect(r.stderr, line).toBe("");
      expect(r.exitCode, line).toBe(0);
      // Compteurs déterministes : la ligne finit sans épuiser son travail, chaque composant de chemin parcouru
      // par le VFS y est compté (STEPS_PER_WORK par unité).
      expect(s.work.left, line).toBeGreaterThanOrEqual(0);
      expect(vfs.walkSteps() - steps, line).toBeLessThanOrEqual(MAX_LINE_WORK * STEPS_PER_WORK);
      expectQuick(performance.now() - t, 3000, line);
    }
    expect(vfs.lstat("/tmp/c")).toBeNull();
  });
});

describe("2. opérande fini par / : un dossier existant est exigé", () => {
  it("cp, mv, touch, rm, ln et les redirections refusent comme GNU et bash", () => {
    const s = makeAccountsSession();
    s.execute("echo f > f; echo fichier > nodir2; ln -s notes ln1; mkdir -p notes/sub");
    expect(s.execute("cp f nodir/")).toMatchObject({ stderr: "cp: cannot create regular file 'nodir/': Not a directory", exitCode: 1 });
    expect(s.world.attacker.vfs.lstat(`${H}/nodir`)).toBeNull();
    expect(s.execute("mv f nodir2/")).toMatchObject({ stderr: "mv: cannot move 'f' to 'nodir2/': Not a directory", exitCode: 1 });
    expect(out(s, "cat nodir2 f")).toBe("fichier\nf\n");
    // coreutils touch : open(O_CREAT) de « x/ » échoue (EISDIR, ignoré), puis utimensat : ENOENT.
    expect(s.execute("touch x/")).toMatchObject({ stderr: "touch: setting times of 'x/': No such file or directory", exitCode: 1 });
    expect(s.execute("touch f/")).toMatchObject({ stderr: "touch: cannot touch 'f/': Not a directory", exitCode: 1 });
    expect(s.world.attacker.vfs.lstat(`${H}/x`)).toBeNull();
    expect(s.execute("echo a > y/")).toMatchObject({ stderr: "bash: y/: Is a directory", exitCode: 1 });
    expect(s.execute("echo a > f/")).toMatchObject({ stderr: "bash: f/: Not a directory", exitCode: 1 });
    expect(s.execute("cp f/ g")).toMatchObject({ stderr: "cp: cannot stat 'f/': Not a directory", exitCode: 1 });
    expect(s.execute("rm f/")).toMatchObject({ stderr: "rm: cannot remove 'f/': Not a directory", exitCode: 1 });
    expect(s.execute("rm ln1/")).toMatchObject({ stderr: "rm: cannot remove 'ln1/': Is a directory", exitCode: 1 });
    // symlink(2) : un nom fini par / qui n'existe pas → ENOENT ; qui existe → EEXIST.
    expect(s.execute("ln -s f absent/")).toMatchObject({ stderr: "ln: failed to create symbolic link 'absent/': No such file or directory", exitCode: 1 });
    expect(s.execute("ln -s x f/")).toMatchObject({ stderr: "ln: failed to create symbolic link 'f/': File exists", exitCode: 1 });
    expect(s.execute("ln -sf x f/")).toMatchObject({ stderr: "ln: cannot remove 'f/': Not a directory", exitCode: 1 });
    // `rm -r lien/` : le contenu du dossier pointé est supprimé, le lien reste (comme GNU).
    expect(s.execute("rm -r ln1/")).toMatchObject({ stderr: "rm: cannot remove 'ln1/': Not a directory", exitCode: 1 });
    expect(out(s, "ls notes; ls -l ln1")).toContain("ln1 -> notes");
    expect(out(s, "ls notes")).toBe("");
    // Un dossier écrit avec / se déplace et se copie normalement.
    expect(s.execute("mv notes/ n2").exitCode).toBe(0);
    expect(s.execute("cp -r n2 copie/").exitCode).toBe(0);
    expect(out(s, "ls -d n2 copie")).toBe("copie\nn2\n");
  });
});

describe("3. P7-R6 : au plus MAX_NODES nœuds par machine (ENOSPC)", () => {
  it("une avalanche de touch s'arrête à la limite", () => {
    const s = makeSession();
    const vfs = s.world.attacker.vfs;
    s.execute("mkdir d; cd d");
    const r = s.execute("for i in {1..200}; do touch a$i-{1..60}; done");
    expect(r.stderr).toContain("No space left on device");
    expect(vfs.nodeCount()).toBe(MAX_NODES);
    expect(s.execute("mkdir z").stderr).toBe("mkdir: cannot create directory 'z': No space left on device");
    s.execute("cd; rm -rf d");
    expect(vfs.nodeCount()).toBeLessThan(50);
  });

  it("cp -r d e ; mv e d/e$i (doublement) s'arrête à la limite, vite", () => {
    const s = makeSession();
    const vfs = s.world.attacker.vfs;
    const t = performance.now();
    s.execute("mkdir d; touch d/f");
    const r = s.execute("for i in {1..20}; do cp -r d e; mv e d/e$i; done");
    expect(r.stderr).toContain("No space left on device");
    expect(vfs.nodeCount()).toBeLessThanOrEqual(MAX_NODES);
    expect(s.work.left).toBeGreaterThanOrEqual(0);
    expectQuick(performance.now() - t, 5000);
  });
});

describe("4. P7-R7 : contrat des événements de fichiers", () => {
  it("mv d'un sous-arbre : un événement par nœud ; cible remplacée : file_modified", () => {
    const s = makeAccountsSession();
    s.execute("mkdir -p d/sub; echo x > d/sub/payload; echo y > b; echo z > c");
    let from = s.events.all().length;
    s.execute("mv d /tmp/trash");
    expect(fileEvents(s, from)).toEqual([
      `deleted ${H}/d/sub/payload`,
      `deleted ${H}/d/sub`,
      `deleted ${H}/d`,
      "created /tmp/trash",
      "created /tmp/trash/sub",
      "created /tmp/trash/sub/payload",
    ]);
    from = s.events.all().length;
    s.execute("mv b c");
    expect(fileEvents(s, from)).toEqual([`deleted ${H}/b`, `modified ${H}/c`]);
  });

  it("cp lit chaque source (file_read), modifie une cible existante, ignore /dev/null ; ln -sf modifie", () => {
    const s = makeAccountsSession();
    let from = s.events.all().length;
    s.execute("cp mission.txt copie; cp mission.txt copie; cp mission.txt /dev/null; ln -s /dev/null dn; cp mission.txt dn");
    expect(fileEvents(s, from)).toEqual([
      `read ${H}/mission.txt`,
      `created ${H}/copie`,
      `read ${H}/mission.txt`,
      `modified ${H}/copie`,
      `read ${H}/mission.txt`,
      `created ${H}/dn`,
      `read ${H}/mission.txt`,
    ]);
    from = s.events.all().length;
    // `ln -sf` puis `> dn` : deux file_modified identiques successifs, fusionnés (P7-R9).
    s.execute("cp -r notes n; ln -sf copie dn; touch /dev/null; echo a > dn");
    expect(fileEvents(s, from)).toEqual([`created ${H}/n`, `read ${H}/notes/todo.txt`, `created ${H}/n/todo.txt`, `modified ${H}/dn`]);
  });

  it("cp émet file_copied après chaque copie (cp -r : chaque fichier), jamais vers /dev/null", () => {
    const s = makeAccountsSession();
    const from = s.events.all().length;
    s.execute("cp mission.txt copie; cp -r notes n; cp mission.txt /dev/null");
    const evs = s.events.all().slice(from).filter((e) => e.type !== "command_run");
    expect(evs.filter((e) => e.type === "file_copied")).toEqual([
      { type: "file_copied", host: "10.10.0.2", from: `${H}/mission.txt`, to: `${H}/copie` },
      { type: "file_copied", host: "10.10.0.2", from: `${H}/notes/todo.txt`, to: `${H}/n/todo.txt` },
    ]);
    // Juste après la lecture et l'écriture de la copie.
    const i = evs.findIndex((e) => e.type === "file_copied");
    expect(evs.slice(i - 2, i).map((e) => e.type)).toEqual(["file_read", "file_created"]);
  });

  it("P7-R8 : au plus MAX_COMMAND_RUN_EVENTS command_run par partie", () => {
    const s = makeSession();
    for (let k = 0; k < 6; k++) s.execute("for i in {1..1000}; do true; false; done");
    expect(s.events.all().filter((e) => e.type === "command_run")).toHaveLength(MAX_COMMAND_RUN_EVENTS);
    s.execute("echo a > f");
    expect(s.events.all()).toContainEqual({ type: "file_created", host: "10.10.0.2", path: `${H}/f` });
  });
});

describe("5. find -exec : erreurs bornées, travail partagé avec les commandes lancées", () => {
  it("les erreurs gardées par find ne dépassent pas la sortie maximale", () => {
    const world = makeTestWorld();
    world.attacker.vfs.mkdirp("/data");
    for (let f = 0; f < 4000; f++) world.attacker.vfs.write(`/data/f${f}`, "");
    const s = makeSession(world);
    const name = "x".repeat(400);
    const find = s.registry.get("find")!;
    const r = find.run({ argv: ["find", "/data", "-exec", name, ";"], stdin: "", session: s, world, host: world.attacker, events: s.events });
    expect((r.stderr ?? "").length).toBeLessThanOrEqual(MAX_OUTPUT + 1000);
    expect((r.stderr ?? "").length).toBeGreaterThan(MAX_OUTPUT / 2);
  });

  it("find . -type d -exec cp -r /etc {} \\; s'arrête vite (travail de la ligne)", () => {
    const s = makeSession();
    const t = performance.now();
    const r = s.execute("find . -type d -exec cp -r /etc {} \\;");
    expect(r.exitCode).toBe(1);
    // Arrêt par le travail de la ligne (ou la limite de nœuds) ; le message final peut être tronqué à 1 Mio.
    expect(s.work.left < 0 || s.world.attacker.vfs.nodeCount() === MAX_NODES).toBe(true);
    expectQuick(performance.now() - t, 5000);
    expect(MAX_LINE_WORK).toBe(100_000);
    // La ligne suivante a de nouveau tout son budget.
    expect(s.execute("find /etc -maxdepth 0").stdout).toBe("/etc\n");
  });
});

describe("6. find : -newer illisible, {} unique avec +, dossier lisible mais non traversable", () => {
  it("messages de GNU find", () => {
    const s = makeAccountsSession();
    expect(s.execute("find . -newer /srv/prive/f")).toMatchObject({ stderr: "find: '/srv/prive/f': Permission denied", exitCode: 1 });
    expect(s.execute("find . -exec echo {} {} +")).toMatchObject({ stderr: "find: Only one instance of {} is supported with -exec ... +", exitCode: 1 });
    s.execute("mkdir -p d/sous; touch d/a; chmod 644 d");
    expect(s.execute("find d")).toMatchObject({
      stdout: "d\n",
      stderr: "find: 'd/a': Permission denied\nfind: 'd/sous': Permission denied",
      exitCode: 1,
    });
  });
});

describe("7. -mtime et -mmin comme GNU findutils", () => {
  it("bornes : -mmin 1 pour un fichier tout neuf (jamais -mmin 0), 24 h pile pour -mtime", () => {
    const clock = { now: new Date("2026-12-10T12:00:00Z") };
    const s = makeAccountsSession(undefined, () => clock.now);
    s.execute("touch neuf jour");
    s.world.attacker.vfs.setAttrs(`${H}/jour`, { mtime: new Date("2026-12-09T12:00:00Z") });
    const names = (line: string) => out(s, line).split("\n").filter(Boolean).map((l) => l.replace("./", ""));
    expect(names("find neuf -mmin 0")).toEqual([]);
    expect(names("find neuf -mmin 1")).toEqual(["neuf"]);
    expect(names("find neuf -mmin -1")).toEqual(["neuf"]);
    expect(names("find jour -mmin +1439")).toEqual(["jour"]);
    expect(names("find jour -mmin 1440")).toEqual([]);
    expect(names("find jour -mmin 1441")).toEqual(["jour"]);
    // Exactement 24 h : -mtime 1 et -mtime -1 (1 jour + 1 s), pas -mtime 0 ni -mtime +0.
    expect(names("find jour -mtime 1")).toEqual(["jour"]);
    expect(names("find jour -mtime -1")).toEqual(["jour"]);
    expect(names("find jour -mtime 0")).toEqual([]);
    expect(names("find jour -mtime +0")).toEqual([]);
    clock.now = new Date("2026-12-10T12:00:01Z");
    expect(names("find jour -mtime +0")).toEqual(["jour"]);
    expect(names("find jour -mtime -1")).toEqual([]);
  });
});

describe("8. petits écarts de GNU", () => {
  it("grep -lc : -l l'emporte ; rm -rf // ; cp vers un lien cassé ; rm sans question hors du terminal", () => {
    const s = makeAccountsSession();
    expect(s.execute("grep -lc vis notes/todo.txt mission.txt")).toMatchObject({ stdout: "notes/todo.txt\n", exitCode: 0 });
    expect(s.execute("rm -rf //")).toMatchObject({
      stderr: "rm: it is dangerous to operate recursively on '//' (same as '/')\nrm: use --no-preserve-root to override this failsafe",
      exitCode: 1,
    });
    s.execute("ln -s nulle-part casse");
    expect(s.execute("cp mission.txt casse")).toMatchObject({ stderr: "cp: not writing through dangling symlink 'casse'", exitCode: 1 });
    expect(s.world.attacker.vfs.lstat(`${H}/nulle-part`)).toBeNull();
    s.execute("echo a > p1; echo a > p2; echo a > p3; chmod 444 p1 p2 p3");
    expect(s.execute("rm p1").stderr).toContain("(CyberLab)");
    expect(s.execute("echo y | rm p1")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("find . -name p2 -exec rm {} \\;")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("rm p3 < mission.txt").exitCode).toBe(0);
    expect(out(s, "ls")).toBe("casse\nmission.txt\nnotes\n");
  });
});

describe("10. dossier courant déplacé", () => {
  it("pwd garde l'ancien chemin ; cd . retrouve le dossier, comme bash (chdir sur le dossier lui-même)", () => {
    const s = makeAccountsSession();
    s.execute("mkdir d; cd d; mv ../d ../e");
    expect(out(s, "pwd")).toBe(`${H}/d\n`);
    expect(s.execute("cd .")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(out(s, "pwd; echo $PWD $OLDPWD")).toBe(`${H}/e\n${H}/e ${H}/d\n`);
    // Dossier supprimé (et non déplacé) : plus rien à retrouver.
    s.execute("mkdir f; cd f; rmdir ../f");
    expect(s.execute("cd .")).toMatchObject({ stderr: "bash: cd: .: No such file or directory", exitCode: 1 });
  });
});

describe("P7-R9 : événements identiques successifs fusionnés ; / final sur un fichier lu", () => {
  it("for … echo x >> f sur plusieurs lignes : un seul file_modified", () => {
    const s = makeAccountsSession();
    s.execute("echo a > f");
    for (let k = 0; k < 5; k++) s.execute("for i in {1..1000}; do echo x >> f; done");
    expect(fileEvents(s)).toEqual([`created ${H}/f`, `modified ${H}/f`]);
    expect(s.world.attacker.vfs.read(`${H}/f`).length).toBe(2 + 5000 * 2);
  });

  it("cat, head, tail, grep, base64, less, file, stat, ls et < sur f/ : Not a directory ; lien/ vers un dossier suivi", () => {
    const s = makeAccountsSession();
    s.execute("echo x > f; ln -s notes ln1");
    const cases: [string, string, number][] = [
      ["cat f/", "cat: f/: Not a directory", 1],
      ["head f/", "head: cannot open 'f/' for reading: Not a directory", 1],
      ["tail f/", "tail: cannot open 'f/' for reading: Not a directory", 1],
      ["grep x f/", "grep: f/: Not a directory", 2],
      ["base64 f/", "base64: f/: Not a directory", 1],
      ["less f/", "f/: Not a directory", 1],
      ["stat f/", "stat: cannot statx 'f/': Not a directory", 1],
      ["ls f/", "ls: cannot access 'f/': Not a directory", 2],
      ["cat < f/", "bash: f/: Not a directory", 1],
    ];
    for (const [line, stderr, exitCode] of cases) expect(s.execute(line), line).toMatchObject({ stderr, exitCode });
    expect(out(s, "file f/")).toBe("f/: cannot open `f/' (Not a directory)\n");
    expect(s.events.all().some((e) => e.type === "file_read" && e.path === `${H}/f`)).toBe(false);
    expect(out(s, "ls ln1/; file ln1/; stat -c %F ln1/")).toBe("todo.txt\nln1/: directory\ndirectory\n");
    expect(out(s, "cat notes/todo.txt")).toBe("scanner\nvisiter\n");
  });
});

describe("Fix round 2", () => {
  it("P7-R10 : chaque événement dépense le travail de la ligne ; au plus MAX_EVENTS par partie, puis lignes refusées", () => {
    const world = makeTestWorld();
    const s = makeSession(world);
    s.execute("mkdir a; cd a; for i in {1..100}; do mkdir d$i; touch d$i/f{1..60}; touch d$i/g{1..30}; done; cd");
    expect(world.attacker.vfs.nodeCount()).toBeGreaterThan(9000);
    // Une ligne : ~9 100 nœuds déplacés par mv, 3 unités chacun (nœud + 2 événements) : la ligne s'arrête avant 12 mv.
    const line = Array.from({ length: 6 }, () => "mv a b; mv b a").join("; ");
    const before = s.events.all().length;
    const first = s.execute(line);
    expect(first.stderr).toContain("mv: (CyberLab) arrêt");
    expect(s.events.all().length - before).toBeLessThan(MAX_LINE_WORK);
    let last = first;
    let n = 0;
    while (!s.events.full() && n++ < 100) last = s.execute(line);
    expect(s.events.full()).toBe(true);
    expect(s.events.all()).toHaveLength(MAX_EVENTS);
    expect(last.stderr).toContain(EVENT_LIMIT_MESSAGE);
    expect(s.execute("ls")).toMatchObject({ stdout: "", stderr: EVENT_LIMIT_MESSAGE, exitCode: 1 });
  });

  it("/ final sur un fichier : chmod, chown, chgrp, du, realpath, find, df, ./f/ ; lien/ suivi", () => {
    const s = makeAccountsSession();
    s.execute("echo 'echo run' > f; chmod +x f; ln -s notes ld");
    const before = s.events.all().length;
    const cases: [string, string, number][] = [
      ["chmod 600 f/", "chmod: cannot access 'f/': Not a directory", 1],
      ["chown recrue f/", "chown: cannot access 'f/': Not a directory", 1],
      ["chgrp recrue f/", "chgrp: cannot access 'f/': Not a directory", 1],
      ["du f/", "du: cannot access 'f/': Not a directory", 1],
      ["realpath f/", "realpath: f/: Not a directory", 1],
      ["find f/", "find: 'f/': Not a directory", 1],
      ["find . -newer f/", "find: 'f/': Not a directory", 1],
      ["df f/", "df: f/: Not a directory", 1],
      ["./f/", "bash: ./f/: Not a directory", 126],
      ["./notes/", "bash: ./notes/: Is a directory", 126],
      ["./absent/", "bash: ./absent/: No such file or directory", 127],
    ];
    for (const [line, stderr, exitCode] of cases) expect(s.execute(line), line).toMatchObject({ stderr, exitCode });
    expect(s.events.all().slice(before).filter((e) => e.type === "perm_changed")).toEqual([]);
    expect(out(s, "du -s ld/; realpath ld/; find ld/ -maxdepth 0")).toBe(`8\tld/\n${H}/notes\nld/\n`);
  });

  it("cp à la limite de nœuds : cannot create regular file … No space left ; pas de file_read si la destination échoue", () => {
    const s = makeAccountsSession();
    const vfs = s.world.attacker.vfs;
    s.execute("mkdir /tmp/fill; echo data > f; echo x > g0");
    for (let i = 0; vfs.nodeCount() < MAX_NODES; i++) vfs.write(`/tmp/fill/x${i}`, "");
    const from = s.events.all().length;
    expect(s.execute("cp f g")).toMatchObject({ stderr: "cp: cannot create regular file 'g': No space left on device", exitCode: 1 });
    expect(s.execute("cp f /root/x")).toMatchObject({ stderr: "cp: cannot create regular file '/root/x': Permission denied", exitCode: 1 });
    expect(fileEvents(s, from)).toEqual([]);
    // Fichier existant : pas de nœud à créer, la copie passe (lue puis modifiée).
    expect(s.execute("cp f g0").exitCode).toBe(0);
    expect(fileEvents(s, from)).toEqual([`read ${H}/f`, `modified ${H}/g0`]);
  });

  it("question de rm seulement si l'entrée est le terminal", () => {
    const s = makeAccountsSession();
    s.execute("echo a > r1; echo a > r2; echo a > r3; echo a > r4; chmod 444 r1 r2 r3 r4");
    expect(s.execute("rm r1").stderr).toContain("(CyberLab)");
    expect(s.execute("rm r1; true").stderr).toContain("(CyberLab)");
    expect(s.execute("true | rm r1")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("rm r2 < /dev/null")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("for i in 1; do rm r3; done < /dev/null")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("for i in 1; do rm r4; done").stderr).toContain("(CyberLab)");
    expect(out(s, "ls r1 r2 r3 r4 2>/dev/null")).toBe("r4\n");
  });
});

describe("Fix round 4 : au plafond, la règle des commandes de jeu porte sur la ligne développée", () => {
  /** Session avec crochets de jeu factices, historique « echo hello; touch zz », journal rempli au plafond. */
  function atCap(): ShellSession {
    const world = makeTestWorld();
    const s = new ShellSession({
      world,
      events: new EventLog(),
      registry: createDefaultRegistry(),
      game: { submitFlag: (f) => f === "CYBERLAB{test}", requestHint: () => ({ objectiveLabel: "o", level: 1, text: "t" }) },
    });
    s.executeLine("echo hello; touch zz");
    s.executeLine("rm zz");
    s.executeLine("echo hello; touch zz");
    world.attacker.vfs.remove(`${H}/zz`);
    for (let i = 0; s.events.all().length < MAX_EVENTS; i++) s.events.emit({ type: "host_discovered", host: `h${i}` });
    expect(s.events.full()).toBe(true);
    return s;
  }

  for (const typed of ["submit !!", "hint !!", "submit !1", "submit !echo", "submit x!!"]) {
    it(`« ${typed} » est refusé ; le rejeu de la ligne journalisée donne le même résultat`, () => {
      const live = atCap();
      const before = live.events.all().length;
      const r = live.executeLine(typed);
      expect(r.output).toMatchObject({ stdout: "", stderr: EVENT_LIMIT_MESSAGE, exitCode: 1 });
      // La ligne journalisée est la ligne développée : c'est elle que le rejeu exécute (sans historique).
      expect(r.line).not.toBe(typed);
      expect(r.line).toContain("touch zz");
      expect(live.events.all().length).toBe(before);
      expect(live.world.attacker.vfs.lstat(`${H}/zz`)).toBeNull();
      const replay = atCap();
      const r2 = replay.executeLine(r.line!, { history: false });
      expect(r2.output).toEqual(r.output);
      expect(replay.events.all().length).toBe(live.events.all().length);
      expect(replay.world.attacker.vfs.lstat(`${H}/zz`)).toBeNull();
    });
  }

  it("submit littéral au plafond : exécuté et identique au rejeu", () => {
    const live = atCap();
    const r = live.executeLine("submit CYBERLAB{test}");
    expect(r.output.stdout).toBe("[+] Flag valide ! Mission accomplie.");
    const replay = atCap();
    expect(replay.executeLine(r.line!, { history: false }).output).toEqual(r.output);
  });
});
