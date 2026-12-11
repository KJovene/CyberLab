import { describe, expect, it } from "vitest";
import { ReplayBudgetError } from "../shell/budget";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession, makeSession, makeTestWorld } from "../testing/fixtures";
import { aloneOnLine } from "./limits";
import { expectQuick, PERF } from "../testing/timing";

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

/** Monde de recherche : configurations, journaux, binaires setuid, dates variées (horloge réglable). */
function findSession(clock: { now: Date } = { now: new Date("2026-12-10T12:00:00Z") }): ShellSession {
  const s = makeAccountsSession(undefined, () => clock.now);
  const vfs = s.world.attacker.vfs;
  vfs.mkdirp("/etc/ssl/certs");
  vfs.write("/etc/a.conf", "a=1\n");
  vfs.write("/etc/ssl/b.conf", "b=2\n");
  vfs.write("/root/secret.conf", "root\n");
  vfs.write("/srv/prive/c.conf", "admin\n");
  s.execute("mkdir -p projet/logs/sub bin vide; echo x > projet/app.conf");
  s.execute("printf 'INFO ok\\nERROR boom\\n' > projet/logs/a.log; echo INFO > projet/logs/b.log; echo 'ERROR x' > projet/logs/sub/c.log");
  s.execute("echo elf > bin/suid; echo elf > bin/sgid; echo elf > bin/normal; chmod 4755 bin/suid; chmod 2755 bin/sgid; chmod 755 bin/normal");
  return s;
}

describe("find : exemples du brief", () => {
  it("find / -name '*.conf' 2>/dev/null ; sans redirection, les dossiers fermés sont signalés (code 1)", () => {
    const s = findSession();
    expect(s.execute("find / -name '*.conf' 2>/dev/null")).toMatchObject({
      stdout: "/etc/a.conf\n/etc/ssl/b.conf\n/home/recrue/projet/app.conf\n",
      stderr: "",
      exitCode: 1,
    });
    const r = s.execute("find / -name '*.conf'");
    expect(r.stderr.split("\n")).toEqual([
      "find: '/etc/sudoers.d': Permission denied",
      "find: '/home/admin': Permission denied",
      "find: '/root': Permission denied",
      "find: '/srv/prive': Permission denied",
    ]);
    expect(r.exitCode).toBe(1);
    expect(s.execute("sudo find / -name '*.conf'").stdout).toBe("");
    expect(s.execute("recrue").stdout).toBe("/etc/a.conf\n/etc/ssl/b.conf\n/home/recrue/projet/app.conf\n/root/secret.conf\n/srv/prive/c.conf\n");
  });

  it("find . -type f -perm -4000 ; -perm exact et /", () => {
    const s = findSession();
    expect(s.execute("find . -type f -perm -4000")).toMatchObject({ stdout: "./bin/suid\n", exitCode: 0 });
    expect(out(s, "find bin -perm /6000")).toBe("bin/sgid\nbin/suid\n");
    expect(out(s, "find bin -type f -perm 755")).toBe("bin/normal\n");
    expect(out(s, "find bin -perm -u=s")).toBe("bin/suid\n");
    expect(s.execute("find bin -perm zz")).toMatchObject({ stderr: "find: invalid mode 'zz'", exitCode: 1 });
  });

  it("find . -user root -size +1k", () => {
    const s = findSession();
    s.execute("cd /srv");
    // Les dossiers (4096 octets) de root correspondent aussi, comme avec GNU find.
    expect(s.execute("find . -user root -size +1k")).toMatchObject({ stdout: ".\n./f\n./partage\n", stderr: "find: './prive': Permission denied", exitCode: 1 });
    expect(out(s, "find . -maxdepth 2 -user admin")).toBe("./partage/secret.txt\n./prive\n");
    expect(out(s, "find . -size -2 -type f -name '*.txt'")).toBe("./partage/public.txt\n./partage/secret.txt\n");
    expect(out(s, "find . -size 1234c")).toBe("./f\n");
    expect(s.execute("find . -user personne")).toMatchObject({ stderr: "find: 'personne' is not the name of a known user", exitCode: 1 });
    expect(s.execute("find . -group personne")).toMatchObject({ stderr: "find: 'personne' is not the name of an existing group", exitCode: 1 });
  });

  it("find . -name '*.log' -exec grep -l ERROR {} \\;", () => {
    const s = findSession();
    expect(s.execute("find . -name '*.log' -exec grep -l ERROR {} \\;")).toMatchObject({
      stdout: "./projet/logs/a.log\n./projet/logs/sub/c.log\n",
      exitCode: 0,
    });
  });

  it("find . -mtime -1 avec l'horloge simulée ; -mtime +n, -mmin, -newer", () => {
    const clock = { now: new Date("2026-12-10T12:00:00Z") };
    const s = findSession(clock);
    s.world.attacker.vfs.setAttrs("/home/recrue/projet/app.conf", { mtime: new Date("2026-12-06T10:00:00Z") });
    clock.now = new Date("2026-12-10T20:00:00Z");
    s.execute("touch projet/neuf");
    expect(out(s, "find projet -type f -mtime -1")).toBe("projet/logs/a.log\nprojet/logs/b.log\nprojet/logs/sub/c.log\nprojet/neuf\n");
    expect(out(s, "find projet -mtime +3")).toBe("projet/app.conf\n");
    expect(out(s, "find projet -mtime 4")).toBe("projet/app.conf\n");
    expect(out(s, "find projet -mmin -60")).toBe("projet\nprojet/neuf\n");
    expect(out(s, "find projet -newer projet/logs/a.log")).toBe("projet\nprojet/neuf\n");
    expect(s.execute("find projet -newer absent")).toMatchObject({ stderr: "find: 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("find projet -mtime x")).toMatchObject({ stderr: "find: invalid argument 'x' to '-mtime'", exitCode: 1 });
  });

  it("find / dans un monde de 3000 fichiers reste sous le budget de rejeu (-exec … + compris)", () => {
    const world = makeTestWorld();
    for (let d = 0; d < 30; d++) {
      world.attacker.vfs.mkdirp(`/data/d${d}`);
      for (let f = 0; f < 100; f++) world.attacker.vfs.write(`/data/d${d}/f${f}.txt`, `ligne ${d}-${f}\n`);
    }
    // Budget de rejeu en temps réel vérifié dans le projet perf seulement ; ici, le travail de la ligne.
    const start = Date.now();
    const s = makeSession(world, PERF ? { shouldStop: () => Date.now() - start > 3000 } : {});
    const r = s.execute("find /");
    expect(s.work.left).toBeGreaterThanOrEqual(0);
    expect(r.exitCode).toBe(1); // /root est fermé à recrue
    expect(r.stdout.split("\n").filter((l) => l.startsWith("/data/")).length).toBe(3030);
    const all = s.execute("find /data -name 'f9*' -type f -exec cat {} +");
    expect(all.stdout.split("\n").length - 1).toBe(30 * 11);
    expect(s.work.left).toBeGreaterThanOrEqual(0);
    expectQuick(Date.now() - start, 3000);
  });

  it("le parcours consulte le budget : un rejeu qui dépasse s'interrompt", () => {
    const world = makeTestWorld();
    world.attacker.vfs.mkdirp("/data");
    for (let f = 0; f < 3000; f++) world.attacker.vfs.write(`/data/f${f}`, "");
    let calls = 0;
    const s = makeSession(world, { shouldStop: () => ++calls > 20 });
    expect(() => s.execute("find /data")).toThrow(ReplayBudgetError);
  });
});

describe("find : expressions", () => {
  it("opérateurs !, -o, -a, parenthèses ; -iname, -type, -maxdepth, -mindepth, -empty, -print", () => {
    const s = findSession();
    expect(out(s, "find projet \\( -name '*.conf' -o -name 'b*' \\) -type f")).toBe("projet/app.conf\nprojet/logs/b.log\n");
    expect(out(s, "find projet -type f ! -name '*.log'")).toBe("projet/app.conf\n");
    expect(out(s, "find projet -not -type f -a -name l*")).toBe("projet/logs\n");
    expect(out(s, "find projet -iname 'A.LOG'")).toBe("projet/logs/a.log\n");
    expect(out(s, "find projet -maxdepth 1")).toBe("projet\nprojet/app.conf\nprojet/logs\n");
    expect(out(s, "find projet -mindepth 2 -type d")).toBe("projet/logs/sub\n");
    expect(out(s, "find . -maxdepth 1 -empty")).toBe("./vide\n");
    expect(out(s, "find projet -name '*.conf' -print -o -name sub -print")).toBe("projet/app.conf\nprojet/logs/sub\n");
    expect(out(s, "find projet/ -maxdepth 1 -type d")).toBe("projet/\nprojet/logs\n");
    s.execute("ln -s projet/app.conf lien");
    expect(out(s, "find . -maxdepth 1 -type l")).toBe("./lien\n");
    expect(out(s, "find /dev -type c")).toBe("/dev/null\n");
    expect(out(s, "find projet -path '*/sub*'")).toBe("projet/logs/sub\nprojet/logs/sub/c.log\n");
    expect(out(s, "find projet -name logs -prune -o -type f -print")).toBe("projet/app.conf\n");
    expect(out(s, "find")).toContain("./projet/logs/a.log\n");
  });

  it("erreurs de GNU find", () => {
    const s = findSession();
    expect(s.execute("find . -name")).toMatchObject({ stderr: "find: missing argument to '-name'", exitCode: 1 });
    expect(s.execute("find . -foo")).toMatchObject({ stderr: "find: unknown predicate '-foo'", exitCode: 1 });
    expect(s.execute("find absent")).toMatchObject({ stderr: "find: 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("find . -type x")).toMatchObject({ stderr: "find: Unknown argument to -type: x", exitCode: 1 });
    expect(s.execute("find . -maxdepth z")).toMatchObject({
      stderr: "find: Expected a positive decimal integer argument to -maxdepth, but got 'z'",
      exitCode: 1,
    });
    expect(s.execute("find . \\( -name a")).toMatchObject({
      stderr: "find: invalid expression; I was expecting to find a ')' somewhere but did not see one.",
      exitCode: 1,
    });
    expect(s.execute("find . -o -name a")).toMatchObject({
      stderr: "find: invalid expression; you have used a binary operator '-o' with nothing before it.",
      exitCode: 1,
    });
    expect(s.execute("find . -name a \\)")).toMatchObject({ stderr: "find: invalid expression; you have too many ')'", exitCode: 1 });
    // Motif non protégé, développé par le shell en plusieurs noms.
    s.execute("touch x.txt y.txt");
    expect(s.execute("find . -name *.txt")).toMatchObject({
      stderr: "find: paths must precede expression: 'x.txt'\nfind: possible unquoted pattern after predicate '-name'?",
      exitCode: 1,
    });
    expect(s.execute("find . -exec cat {}")).toMatchObject({ stderr: "find: missing argument to '-exec'", exitCode: 1 });
    expect(s.execute("find . -regex x").stderr).toContain("(CyberLab)");
    expect(s.execute("find . -name a -maxdepth 1").stderr).toBe(
      "find: warning: you have specified the global option -maxdepth after the argument -name, but global options are not positional, i.e., -maxdepth affects tests specified before it as well as those specified after it.  Please specify global options before other arguments.",
    );
  });
});

describe("find : actions", () => {
  it("-exec passe par la session : droits de l'utilisateur, {} dans un mot, + groupe les fichiers", () => {
    const s = findSession();
    const r = s.execute("find /srv/partage -type f -exec cat {} \\;");
    expect(r).toMatchObject({ stdout: "motif public\n", stderr: "cat: /srv/partage/secret.txt: Permission denied", exitCode: 0 });
    expect(out(s, "find projet/logs -name '*.log' -exec echo fichier:{}: \\;")).toBe(
      "fichier:projet/logs/a.log:\nfichier:projet/logs/b.log:\nfichier:projet/logs/sub/c.log:\n",
    );
    expect(out(s, "find projet/logs -name '*.log' -exec echo {} +")).toBe("projet/logs/a.log projet/logs/b.log projet/logs/sub/c.log\n");
    expect(s.execute("find /srv/partage -type f -exec cat {} +")).toMatchObject({ stdout: "motif public\n", exitCode: 1 });
    expect(s.events.all().filter((e) => e.type === "command_run" && e.name === "cat").length).toBeGreaterThanOrEqual(3);
  });

  it("-exec : commande inconnue ou interne au shell, commande interactive refusée comme dans une liste", () => {
    const s = findSession();
    expect(s.execute("find . -maxdepth 0 -exec nope {} \\;")).toMatchObject({ stderr: "find: 'nope': No such file or directory", exitCode: 0 });
    expect(s.execute("find . -maxdepth 0 -exec cd {} \\;")).toMatchObject({ stderr: "find: 'cd': No such file or directory" });
    expect(s.execute("find . -maxdepth 0 -exec ssh admin@10.10.0.10 \\;").stderr).toBe(aloneOnLine("ssh", "ssh admin@10.10.0.10"));
    expect(s.inMode()).toBe(false);
    expect(s.execute("find . -maxdepth 0 -exec su admin \\;").stderr).toBe(aloneOnLine("su", "su admin"));
    expect(s.inMode()).toBe(false);
  });

  it("-exec imbriqué : travail borné pour toute la commande", () => {
    const world = makeTestWorld();
    world.attacker.vfs.mkdirp("/data");
    for (let f = 0; f < 400; f++) world.attacker.vfs.write(`/data/f${f}`, "");
    const s = makeSession(world);
    // 401 × 401 fichiers examinés : au-delà de la borne partagée par les find imbriqués.
    const r = s.execute("find /data -exec find /data \\;");
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("(CyberLab)");
  });

  it("-delete : fichiers puis dossiers vidés (ordre -depth) ; file_deleted ; erreurs", () => {
    const s = findSession();
    expect(s.execute("find projet/logs -delete").exitCode).toBe(0);
    expect(out(s, "ls projet")).toBe("app.conf\n");
    expect(s.events.all().filter((e) => e.type === "file_deleted").map((e) => e.type === "file_deleted" && e.path)).toEqual([
      "/home/recrue/projet/logs/a.log",
      "/home/recrue/projet/logs/b.log",
      "/home/recrue/projet/logs/sub/c.log",
      "/home/recrue/projet/logs/sub",
      "/home/recrue/projet/logs",
    ]);
    expect(s.execute("find /srv/partage -name secret.txt -delete")).toMatchObject({
      stderr: "find: cannot delete '/srv/partage/secret.txt': Permission denied",
      exitCode: 1,
    });
    expect(out(s, "find projet -depth")).toBe("projet/app.conf\nprojet\n");
  });
});
