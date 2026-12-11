import { describe, expect, it } from "vitest";
import { sshPublicKey } from "../services/ssh";
import { modeOutput } from "../shell/modes";
import { ShellSession } from "../shell/session";
import { EventLog } from "../events/eventLog";
import { createDefaultRegistry } from "./registry";
import { UnboundShellError } from "../shell/budget";
import { expectQuick } from "../testing/timing";
import { makeFtpWorld, makeSession, makeSshWorld, TEST_PRIVATE_KEY } from "../testing/fixtures";

const makeFtpLike = () => makeFtpWorld();
import { cronLineRuns, ifaceOf, MAX_PROCS } from "../world/processes";
import type { Host, Proc, World } from "../world/types";

const T0 = new Date("2026-12-10T13:32:00Z");

/**
 * web01 (10.10.0.10, Ubuntu 22.04, sshd + nginx) démarré le 8 décembre à 06:12, avec trois processus
 * déclarés (dont une tâche relancée par la crontab d'admin) ; kali démarre 14 min 23 s avant T0.
 */
function sysWorld(clock: () => Date = () => T0, extra: Partial<Host> = {}): World {
  const w = makeSshWorld(sshPublicKey(TEST_PRIVATE_KEY)!, clock);
  const web01 = w.hosts[1];
  web01.bootedAt = new Date("2026-12-08T06:12:00Z");
  web01.processes = [
    { pid: 4100, ppid: 1, user: "sauvegarde", command: "/usr/bin/rsync --daemon", startedAt: new Date("2026-12-08T06:12:30Z"), cpu: 0, mem: 0.1, stat: "Ss" },
    { pid: 4242, ppid: 1, user: "deploy", command: "/usr/bin/python3 /opt/app/worker.py", startedAt: new Date("2026-12-10T08:15:00Z"), cpu: 1.2, mem: 2.1 },
    {
      pid: 4300,
      ppid: 512,
      user: "admin",
      command: "/bin/sh /usr/local/bin/sync.sh",
      startedAt: new Date("2026-12-09T22:00:00Z"),
      cpu: 97.5,
      mem: 0.4,
      respawn: { cron: "sync.sh" },
    },
  ];
  web01.cron = { admin: "# sauvegarde continue\n* * * * * /usr/local/bin/sync.sh\n" };
  Object.assign(web01, extra);
  return w;
}

function session(clock?: () => Date) {
  return makeSession(sysWorld(clock));
}

const web01Of = (s: ReturnType<typeof makeSession>) => s.world.hosts[1];

/** Shell ouvert sur web01 comme après une connexion ssh. */
function onWeb01(s: ReturnType<typeof makeSession>, user = "admin") {
  const home = user === "root" ? "/root" : `/home/${user}`;
  s.pushHost({ host: web01Of(s), user, home, cwd: home, label: "10.10.0.10" });
  return s;
}

/** Connexion ssh complète à web01 en admin. */
function sshWeb01(s: ReturnType<typeof makeSession>) {
  s.execute("ssh admin@10.10.0.10");
  s.execute("yes");
  s.execute("S3cret!");
  expect(s.currentHost.ip).toBe("10.10.0.10");
  return s;
}

const pids = (h: Host) => (h.processes ?? []).map((p) => p.pid);
const proc = (h: Host, pid: number) => (h.processes ?? []).find((p) => p.pid === pid);

describe("table des processus", () => {
  it("préparée : init, noyau, démons, services en écoute, processus déclarés ; numéros déterministes", () => {
    const s = session();
    const web01 = web01Of(s);
    expect(pids(web01)).toEqual(expect.arrayContaining([1, 2, 233, 262, 512, 517, 540, 600, 608, 609, 4100, 4242, 4300]));
    expect(proc(web01, 600)).toMatchObject({ user: "root", command: "sshd: /usr/bin/sshd -D [listener] 0 of 10-100 startups".replace("/usr/bin/", "/usr/sbin/"), service: "ssh", ppid: 1 });
    expect(proc(web01, 608)).toMatchObject({ user: "root", service: "nginx" });
    expect(proc(web01, 609)).toMatchObject({ user: "www-data", ppid: 608, command: "nginx: worker process" });
    expect(proc(web01, 2)).toMatchObject({ command: "[kthreadd]", kernel: true, ppid: 0 });
    // Le suivant part du plus grand numéro déclaré.
    expect(web01.system!.nextPid).toBe(4301);
    // Données simples : la table se recopie et deux parties identiques donnent la même.
    expect(structuredClone(web01.processes)).toEqual(web01.processes);
    expect(JSON.stringify(web01Of(session()).processes)).toBe(JSON.stringify(web01.processes));
  });

  it("le terminal du joueur sur kali, puis ssh et su : chaîne de parents, $$, fermeture", () => {
    const s = sshWeb01(session());
    const kali = s.world.attacker;
    const web01 = web01Of(s);
    expect(proc(kali, 541)).toMatchObject({ command: "/usr/bin/qterminal", user: "recrue" });
    expect(proc(kali, 542)).toMatchObject({ command: "bash", user: "recrue", tty: "pts/0", ppid: 541 });
    expect(proc(kali, 543)).toMatchObject({ command: "ssh admin@10.10.0.10", user: "recrue", tty: "pts/0", ppid: 542 });
    expect(proc(web01, 4301)).toMatchObject({ command: "sshd: admin [priv]", user: "root", ppid: 600 });
    expect(proc(web01, 4302)).toMatchObject({ command: "sshd: admin@pts/0", user: "admin", ppid: 4301 });
    expect(proc(web01, 4303)).toMatchObject({ command: "-bash", user: "admin", tty: "pts/0", ppid: 4302, from: "10.10.0.2" });
    expect(s.execute("echo $$").stdout).toBe("4303\n");
    s.execute("su -");
    s.execute("toor");
    expect(s.prompt()).toBe("root@web01:~# ");
    expect(proc(web01, 4304)).toMatchObject({ command: "su -", user: "root", tty: "pts/0", ppid: 4303 });
    expect(proc(web01, 4305)).toMatchObject({ command: "-bash", user: "root", tty: "pts/0", ppid: 4304 });
    expect(s.execute("echo $$").stdout).toBe("4305\n");
    s.execute("exit");
    s.execute("exit");
    expect(pids(web01).filter((p) => p > 4300)).toEqual([]);
    expect(proc(kali, 543)).toBeUndefined();
    expect(s.execute("echo $$").stdout).toBe("542\n");
  });

  it("table bornée à MAX_PROCS processus par machine", () => {
    const many: Proc[] = Array.from({ length: 1200 }, (_, i) => ({
      pid: 5000 + i,
      ppid: 1,
      user: "root",
      command: `/usr/bin/worker --id ${i}`,
      startedAt: T0,
      cpu: 0,
      mem: 0,
    }));
    const s = makeSession(sysWorld(() => T0, { processes: many }));
    const web01 = web01Of(s);
    expect(web01.processes!.length).toBe(MAX_PROCS);
    onWeb01(s, "root");
    expect(web01.processes!.length).toBe(MAX_PROCS);
    const r = s.execute("ps aux | wc -l");
    expect(r.exitCode).toBe(0);
    expect(Number(r.stdout.trim())).toBe(MAX_PROCS + 3);
  });
});

describe("ps", () => {
  it("ps aux : colonnes et alignement de procps", () => {
    const s = onWeb01(session());
    const out = s.execute("ps aux").stdout.split("\n");
    expect(out[0]).toBe("USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND");
    expect(out[1]).toBe("root           1  0.0  0.6 168120 12960 ?        Ss   Dec08   0:00 /sbin/init");
    expect(out[2]).toBe("root           2  0.0  0.0      0     0 ?        S    Dec08   0:00 [kthreadd]");
    expect(out).toContain("root         512  0.0  0.1   6608  2732 ?        Ss   Dec08   0:00 /usr/sbin/cron -f");
    expect(out).toContain("root         540  0.0  0.0   5868  1052 tty1     Ss+  Dec08   0:00 /sbin/agetty -o -p -- \\u --noclear - linux");
    expect(out).toContain("sauvega+    4100  0.0  0.1   7721  2014 ?        Ss   Dec08   0:00 /usr/bin/rsync --daemon");
    expect(out).toContain("deploy      4242  1.2  2.1  80222 42292 ?        S    08:15   3:48 /usr/bin/python3 /opt/app/worker.py");
    expect(out).toContain("admin       4300 97.5  0.4  18597  8056 ?        R    Dec09 908:42 /bin/sh /usr/local/bin/sync.sh");
    // Le shell de la session et ps lui-même, triés par numéro.
    expect(out.slice(-4)).toEqual([
      "admin       4302  0.0  0.3  17712  6520 ?        S    13:32   0:00 sshd: admin@pts/0",
      "admin       4303  0.0  0.3   8928  5248 pts/0    Ss   13:32   0:00 -bash",
      "admin       4304  0.0  0.1  10360  3972 pts/0    R+   13:32   0:00 ps aux",
      "",
    ]);
    const nums = out.slice(1, -1).map((l) => Number(l.slice(9, 16)));
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
  });

  it("ps aux | grep cron | grep -v grep : les maillons du tube tournent aussi", () => {
    const s = session();
    expect(s.execute("ps aux | grep cron").stdout).toBe(
      "root         512  0.0  0.1   6608  2732 ?        Ss   13:17   0:00 /usr/sbin/cron -f\n" +
        "recrue       544  0.0  0.1   6332  2112 pts/0    S+   13:32   0:00 grep cron\n",
    );
    expect(s.execute("ps aux | grep cron | grep -v grep").stdout).toBe("root         512  0.0  0.1   6608  2732 ?        Ss   13:17   0:00 /usr/sbin/cron -f\n");
  });

  it("les autres maillons montrent les variables développées", () => {
    const s = onWeb01(session());
    expect(s.execute('ps aux | grep "$USER" | grep grep').stdout).toMatch(/^admin +\d+ .* grep admin\n/);
  });

  it("texte des maillons borné et calculé seulement quand ps le lit (énormes variables)", () => {
    const s = session();
    s.execute("X=$(seq 1 50000)");
    const t = Date.now();
    const r = s.execute(`echo "${"$X".repeat(3000)}" | cat`);
    expectQuick(Date.now() - t, 2000);
    expect(r.exitCode).not.toBe(0);
    expect(s.execute('ps aux | tee /tmp/ps.txt | : "$X"').exitCode).toBe(0);
    const out = s.execute("cat /tmp/ps.txt").stdout.split("\n");
    const sibling = out.find((l) => l.includes(" : 1?2?3?"))!;
    expect(sibling).toBeDefined();
    expect(sibling.length).toBeLessThan(4200);
  });

  it("ps sans option, ps -ef, ps -u, ps -p, ps x", () => {
    const s = session();
    expect(s.execute("ps").stdout).toBe("    PID TTY          TIME CMD\n    542 pts/0    00:00:00 bash\n    543 pts/0    00:00:00 ps\n");
    onWeb01(s);
    const ef = s.execute("ps -ef").stdout.split("\n");
    expect(ef[0]).toBe("UID          PID    PPID  C STIME TTY          TIME CMD");
    expect(ef).toContain("admin       4300     512 97 Dec09 ?        15:08:42 /bin/sh /usr/local/bin/sync.sh");
    expect(ef).toContain("root           2       0  0 Dec08 ?        00:00:00 [kthreadd]");
    expect(s.execute("ps -u deploy").stdout).toBe("    PID TTY          TIME CMD\n   4242 ?        00:03:48 python3\n");
    expect(s.execute("ps -p 1,4242").stdout).toBe("    PID TTY          TIME CMD\n      1 ?        00:00:00 init\n   4242 ?        00:03:48 python3\n");
    expect(s.execute("ps x").stdout).toBe(
      [
        "    PID TTY      STAT   TIME COMMAND",
        "   4300 ?        R    908:42 /bin/sh /usr/local/bin/sync.sh",
        "   4302 ?        S      0:00 sshd: admin@pts/0",
        "   4303 pts/0    Ss     0:00 -bash",
        "   4307 pts/0    R+     0:00 ps x",
        "",
      ].join("\n"),
    );
    expect(s.execute("ps -p 99999")).toMatchObject({ stdout: "    PID TTY          TIME CMD\n", exitCode: 1 });
  });

  it("formes non simulées", () => {
    const s = session();
    expect(s.execute("ps --forest")).toMatchObject({ stderr: expect.stringContaining("non simulée"), exitCode: 2 });
    expect(s.execute("ps -eo pid,cmd")).toMatchObject({ stderr: expect.stringContaining("non simulée"), exitCode: 2 });
    expect(s.execute("ps auxf")).toMatchObject({ stderr: expect.stringContaining("non simulée"), exitCode: 2 });
  });
});

describe("kill", () => {
  it("par le propriétaire : processus retiré, événement ; un autre utilisateur est refusé", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("kill 4242")).toMatchObject({ stdout: "", stderr: "bash: kill: (4242) - Operation not permitted", exitCode: 1 });
    expect(proc(web01Of(s), 4242)).toBeDefined();
    s.execute("exit");
    onWeb01(s, "deploy");
    expect(s.execute("kill 4242")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(proc(web01Of(s), 4242)).toBeUndefined();
    expect(s.events.all()).toContainEqual({ type: "process_killed", host: "10.10.0.10", pid: 4242, command: "/usr/bin/python3 /opt/app/worker.py", signal: "TERM" });
    expect(s.execute("kill 4242")).toMatchObject({ stderr: "bash: kill: (4242) - No such process", exitCode: 1 });
  });

  it("signaux par nom ou numéro, kill -l, erreurs de bash", () => {
    const s = onWeb01(session(), "root");
    expect(s.execute("kill -l").stdout.split("\n")[0]).toBe(" 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 4) SIGILL\t 5) SIGTRAP");
    expect(s.execute("kill -l").stdout).toContain("31) SIGSYS\t34) SIGRTMIN\t35) SIGRTMIN+1");
    expect(s.execute("kill -l 9 15").stdout).toBe("KILL\nTERM\n");
    expect(s.execute("kill -l SIGKILL").stdout).toBe("9\n");
    expect(s.execute("kill -l 137").stdout).toBe("KILL\n");
    expect(s.execute("kill -FOO 4242")).toMatchObject({ stderr: "bash: kill: FOO: invalid signal specification", exitCode: 1 });
    expect(s.execute("kill abc")).toMatchObject({ stderr: "bash: kill: abc: arguments must be process or job IDs", exitCode: 1 });
    expect(s.execute("kill %1")).toMatchObject({ stderr: "bash: kill: %1: no such job", exitCode: 1 });
    expect(s.execute("kill")).toMatchObject({ stderr: "kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]", exitCode: 2 });
    expect(s.execute("kill -0 4242").exitCode).toBe(0);
    expect(s.execute("kill -s KILL 4242").exitCode).toBe(0);
    expect(s.events.all()).toContainEqual(expect.objectContaining({ type: "process_killed", pid: 4242, signal: "KILL" }));
    expect(s.execute("kill -SIGKILL 4100").exitCode).toBe(0);
    expect(s.execute("kill -n 9 4300").exitCode).toBe(0);
    expect(pids(web01Of(s))).not.toContain(4100);
  });

  it("init et les threads du noyau : refusés pour un utilisateur, ignorés même par root", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("kill 1")).toMatchObject({ stderr: "bash: kill: (1) - Operation not permitted", exitCode: 1 });
    expect(s.execute("kill -9 2")).toMatchObject({ stderr: "bash: kill: (2) - Operation not permitted", exitCode: 1 });
    s.execute("exit");
    onWeb01(s, "root");
    expect(s.execute("kill -9 1 2 13").exitCode).toBe(0);
    expect(pids(web01Of(s))).toEqual(expect.arrayContaining([1, 2, 13]));
    expect(s.events.all().some((e) => e.type === "process_killed")).toBe(false);
  });

  it("STOP, puis TERM en attente, exécuté par CONT", () => {
    const s = onWeb01(session(), "root");
    s.execute("kill -STOP 4242");
    expect(s.execute("ps aux | grep worker.py | grep -v grep").stdout).toContain(" T    08:15 ");
    s.execute("kill 4242");
    expect(proc(web01Of(s), 4242)).toBeDefined();
    s.execute("kill -CONT 4242");
    expect(proc(web01Of(s), 4242)).toBeUndefined();
    // Le signal qui l'a tué est le TERM en attente, pas CONT.
    expect(s.events.all()).toContainEqual(expect.objectContaining({ type: "process_killed", pid: 4242, signal: "TERM" }));
    expect(s.events.all().some((e) => e.type === "process_killed" && e.signal === "CONT")).toBe(false);
  });

  it("son propre shell : TERM ignoré ; KILL ferme la session ssh ; refusé sur kali", () => {
    const s = sshWeb01(session());
    expect(s.execute("kill $$")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(s.currentHost.ip).toBe("10.10.0.10");
    const r = s.execute("kill -9 $$; echo encore");
    expect(r).toMatchObject({ stdout: "Connection to 10.10.0.10 closed.\n", exitCode: 255 });
    expect(s.currentHost.ip).toBe("10.10.0.2");
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    expect(pids(web01Of(s)).filter((p) => p > 4300)).toEqual([]);
    expect(s.events.all()).toContainEqual({ type: "process_killed", host: "10.10.0.10", pid: 4303, command: "-bash", signal: "KILL" });
    const k = s.execute("kill -9 $$");
    expect(k).toMatchObject({ exitCode: 1 });
    expect(k.stderr).toContain("(CyberLab)");
    expect(s.execute("echo $$").stdout).toBe("542\n");
  });

  it("dans un tube : la session se ferme sans abîmer l'état du shell de kali", () => {
    const s = sshWeb01(session());
    s.execute("cd /tmp; export X=distant");
    s.execute("kill -9 $$ | cat");
    expect(s.currentHost.ip).toBe("10.10.0.2");
    expect(s.execute("pwd; echo $HOME ${X:-vide}").stdout).toBe("/home/recrue\n/home/recrue vide\n");
  });

  it("lancé par xargs ou sudo : messages du programme kill (procps)", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("echo 4242 99999 abc | xargs kill")).toMatchObject({
      stderr: "kill: (4242): Operation not permitted\nkill: (99999): No such process\nkill: failed to parse argument: 'abc'",
      exitCode: 123,
    });
  });

  it("tuer le sshd de sa propre session depuis un shell root : la connexion se ferme", () => {
    const s = sshWeb01(session());
    s.execute("su -");
    s.execute("toor");
    expect(s.execute("kill 4301")).toMatchObject({ stdout: "Connection to 10.10.0.10 closed by remote host.\nConnection to 10.10.0.10 closed.\n", exitCode: 255 });
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    expect(pids(web01Of(s)).filter((p) => p > 4300)).toEqual([]);
    expect(proc(s.world.attacker, 543)).toBeUndefined();
  });

  it("tuer le shell su : retour au shell d'avant, comme bash l'affiche", () => {
    const s = sshWeb01(session());
    s.execute("su -");
    s.execute("toor");
    expect(s.execute("kill -9 4305")).toMatchObject({ stderr: "Killed", exitCode: 137 });
    expect(s.prompt()).toBe("admin@web01:~$ ");
  });

  it("processus principal d'un service : arrêt de l'unité, relance selon systemd", () => {
    const s = onWeb01(session(), "root");
    // nginx (Restart=no) : SIGTERM, fin propre, l'unité s'arrête avec ses ouvriers.
    s.execute("kill 608");
    expect(pids(web01Of(s))).not.toContain(609);
    expect(s.execute("systemctl is-active nginx")).toMatchObject({ stdout: "inactive\n", exitCode: 3 });
    expect(s.events.all()).toContainEqual({ type: "service_changed", host: "10.10.0.10", service: "nginx", action: "killed", state: "inactive" });
    // sshd (Restart=on-failure) : SIGKILL, systemd le relance (nouveau numéro).
    s.execute("kill -9 600");
    expect(s.execute("systemctl is-active ssh").stdout).toBe("active\n");
    expect(web01Of(s).processes!.find((p) => p.service === "ssh")!.pid).toBeGreaterThan(4300);
    expect(s.events.all()).toContainEqual({ type: "service_changed", host: "10.10.0.10", service: "ssh", action: "killed", state: "active" });
  });
});

describe("respawn : relance au pas d'horloge suivant", () => {
  function ticking() {
    let now = T0.getTime();
    const clock = () => new Date(now);
    return { clock, tick: () => (now += 1000) };
  }

  it("tué, il revient au pas suivant tant que la crontab le lance ; la crontab vidée, il ne revient plus", () => {
    const { clock, tick } = ticking();
    const s = onWeb01(makeSession(sysWorld(clock)), "admin");
    expect(s.execute("pgrep -f sync.sh").stdout).toBe("4300\n");
    s.execute("kill 4300");
    expect(s.execute("pgrep -f sync.sh")).toMatchObject({ stdout: "", exitCode: 1 });
    tick();
    expect(s.execute("pgrep -f sync.sh").stdout).toBe("4304\n");
    expect(proc(web01Of(s), 4304)).toMatchObject({ ppid: 512, user: "admin", startedAt: new Date(T0.getTime() + 1000) });
    s.execute("crontab -r");
    s.execute("kill -9 4304");
    tick();
    tick();
    expect(s.execute("pgrep -f sync.sh").exitCode).toBe(1);
  });

  it("relance évaluée au début de chaque ligne (sans consulter la table) et notée par process_respawned", () => {
    const { clock, tick } = ticking();
    const s = onWeb01(makeSession(sysWorld(clock)), "admin");
    s.execute("kill 4300");
    tick();
    // Ligne suivante, sans ps ni kill : cron l'a déjà relancé (sa ligne était encore là à ce pas).
    s.execute("echo rien");
    const respawned = s.events.all().filter((e) => e.type === "process_respawned");
    expect(respawned).toEqual([{ type: "process_respawned", host: "10.10.0.10", pid: 4304, command: "/bin/sh /usr/local/bin/sync.sh", user: "admin" }]);
    // Crontab vidée après coup : le processus relancé tourne toujours, il faut le tuer de nouveau.
    tick();
    s.execute("crontab -r");
    expect(s.execute("pgrep -f sync.sh").stdout).toBe("4304\n");
    s.execute("kill 4304");
    tick();
    s.execute("echo rien");
    tick();
    expect(s.execute("pgrep -f sync.sh").exitCode).toBe(1);
    expect(s.events.all().filter((e) => e.type === "process_respawned")).toHaveLength(1);
  });

  it("une ligne de réglage (NOM=valeur) ou un commentaire qui cite le programme ne le relance pas", () => {
    const { clock, tick } = ticking();
    const s = onWeb01(makeSession(sysWorld(clock)), "admin");
    s.execute("echo 'X=/usr/local/bin/sync.sh' > c.txt; echo '# * * * * * /usr/local/bin/sync.sh' >> c.txt; crontab c.txt");
    s.execute("kill 4300");
    tick();
    s.execute("echo rien");
    tick();
    expect(s.execute("pgrep -f sync.sh").exitCode).toBe(1);
    expect(cronLineRuns("SHELL=/bin/bash\nX=sync.sh\n", "sync.sh")).toBe(false);
    expect(cronLineRuns("@hourly /usr/local/bin/sync.sh\n", "sync.sh")).toBe(true);
    // @reboot : seulement au démarrage de la machine, jamais pendant la partie.
    expect(cronLineRuns("@reboot /usr/local/bin/sync.sh\n", "sync.sh")).toBe(false);
    expect(cronLineRuns("@reboot admin /usr/local/bin/sync.sh\n", "sync.sh", "admin")).toBe(false);
    // Crontab du système : le champ utilisateur compte, et le texte doit être dans la commande.
    expect(cronLineRuns("* * * * * admin /usr/local/bin/sync.sh\n", "sync.sh", "admin")).toBe(true);
    expect(cronLineRuns("* * * * * root /usr/local/bin/sync.sh\n", "sync.sh", "admin")).toBe(false);
    expect(cronLineRuns("* * * * * admin /bin/true\n", "admin", "admin")).toBe(false);
  });

  it("tué puis crontab vidée sur la même ligne : il ne revient pas", () => {
    const { clock, tick } = ticking();
    const s = onWeb01(makeSession(sysWorld(clock)), "admin");
    s.execute("kill 4300; crontab -r");
    tick();
    s.execute("echo rien");
    tick();
    expect(s.execute("pgrep -f sync.sh").exitCode).toBe(1);
    expect(s.events.some((e) => e.type === "process_respawned")).toBe(false);
  });

  it("systemctl stop cron : plus de relance ; start cron : elles reprennent (« tué → revient → c'est cron »)", () => {
    const { clock, tick } = ticking();
    const s = onWeb01(makeSession(sysWorld(clock)), "root");
    s.execute("systemctl stop cron");
    s.execute("kill 4300");
    tick();
    tick();
    expect(s.execute("pgrep -f sync.sh").exitCode).toBe(1);
    s.execute("systemctl start cron");
    tick();
    expect(s.execute("pgrep -f sync.sh").exitCode).toBe(0);
  });

  it("crontabs énormes : la relance n'est évaluée qu'une fois par pas d'horloge, et comptée", () => {
    const { clock, tick } = ticking();
    const s = onWeb01(makeSession(sysWorld(clock)), "root");
    const web01 = web01Of(s);
    const big = Array.from({ length: 7500 }, (_, i) => `* * * * * root /bin/true # ${i}`).join("\n") + "\n";
    web01.vfs.write("/etc/crontab", big);
    web01.vfs.mkdirp("/etc/cron.d");
    for (let i = 0; i < 12; i++) web01.vfs.write(`/etc/cron.d/f${i}`, big);
    s.execute("crontab -u admin -r");
    s.execute("kill -9 4300");
    tick();
    const t = Date.now();
    const r = s.execute("for i in $(seq 1 50); do kill -0 $(seq -s ' ' 1 64) 2>/dev/null; done; pgrep -f sync.sh");
    expectQuick(Date.now() - t, 1500);
    expect(r.stdout).toBe("");
    // Lu une fois pour ce pas : le travail de la ligne a été débité.
    expect(s.work.left).toBeLessThan(100_000 - 3_000_000 / 256 + 2000);
  });

  it("déterministe : la même suite d'actions donne la même table", () => {
    const run = () => {
      const { clock, tick } = ticking();
      const s = onWeb01(makeSession(sysWorld(clock)), "admin");
      const outs: string[] = [];
      for (const line of ["kill 4300", "ps aux", "kill 4300", "pgrep -f sync", "ps -ef", "kill 4304"]) {
        tick();
        outs.push(s.execute(line).stdout);
      }
      return outs.join("\u0000");
    };
    expect(run()).toBe(run());
  });
});

describe("pgrep, pkill", () => {
  it("nom du processus, ligne entière, utilisateur, liste", () => {
    const s = onWeb01(session());
    expect(s.execute("pgrep cron").stdout).toBe("512\n");
    expect(s.execute("pgrep -l nginx").stdout).toBe("608 nginx\n609 nginx\n");
    expect(s.execute("pgrep -a -u deploy").stdout).toBe("4242 /usr/bin/python3 /opt/app/worker.py\n");
    expect(s.execute("pgrep -c sshd").stdout).toBe("3\n");
    expect(s.execute("pgrep -f 'worker\\.py$'").stdout).toBe("4242\n");
    expect(s.execute("pgrep nope")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("pgrep")).toMatchObject({ stderr: "pgrep: no matching criteria specified\nTry `pgrep --help' for more information.", exitCode: 2 });
    expect(s.execute("pgrep python3_worker_long")).toMatchObject({
      stderr: "pgrep: pattern that searches for process name longer than 15 characters will result in zero matches\nTry `pgrep -f' option to match against the complete command line.",
      exitCode: 1,
    });
  });

  it("pkill : droits, signal, événements ; motif trop coûteux refusé", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("pkill -f worker.py")).toMatchObject({ stderr: "pkill: killing pid 4242 failed: Operation not permitted", exitCode: 1 });
    s.execute("exit");
    onWeb01(s, "root");
    expect(s.execute("pkill -9 -f worker.py")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.events.all()).toContainEqual(expect.objectContaining({ type: "process_killed", pid: 4242, signal: "KILL" }));
    // Les shells interactifs ignorent SIGTERM.
    expect(s.execute("pkill bash").exitCode).toBe(0);
    expect(s.currentHost.ip).toBe("10.10.0.10");
    expect(s.execute(`pkill -f '${"a".repeat(300)}'`)).toMatchObject({ stderr: expect.stringContaining("pkill: "), exitCode: 2 });
    expect(s.execute("pgrep -f '('")).toMatchObject({ exitCode: 2 });
  });
});

describe("systemctl", () => {
  it("status ssh : dérivé du service et de ses processus", () => {
    const s = onWeb01(session());
    expect(s.execute("systemctl status ssh")).toMatchObject({
      stdout: [
        "● ssh.service - OpenBSD Secure Shell server",
        "     Loaded: loaded (/lib/systemd/system/ssh.service; enabled; vendor preset: enabled)",
        "     Active: active (running) since Tue 2026-12-08 06:12:07 UTC; 2 days ago",
        "       Docs: man:sshd(8)",
        "             man:sshd_config(5)",
        "    Process: 599 ExecStartPre=/usr/sbin/sshd -t (code=exited, status=0/SUCCESS)",
        "   Main PID: 600 (sshd)",
        "      Tasks: 1 (limit: 2307)",
        "     Memory: 9.0M",
        "        CPU: 60ms",
        "     CGroup: /system.slice/ssh.service",
        '             └─600 "sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups"',
        "",
      ].join("\n"),
      exitCode: 0,
    });
    expect(s.execute("systemctl status nginx.service").stdout).toContain(
      '             ├─608 "nginx: master process /usr/sbin/nginx -g daemon on; master_process on;"\n             └─609 "nginx: worker process"\n',
    );
    expect(s.execute("systemctl is-active ssh")).toMatchObject({ stdout: "active\n", exitCode: 0 });
    expect(s.execute("systemctl is-enabled cron").stdout).toBe("enabled\n");
    expect(s.execute("systemctl status nope")).toMatchObject({ stderr: "Unit nope.service could not be found.", exitCode: 4 });
  });

  it("start/stop/restart réservés à root : polkit sans agent (Ubuntu), Access denied (Debian, Kali)", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("systemctl stop ssh")).toMatchObject({
      stdout: "",
      stderr: "Failed to stop ssh.service: Interactive authentication required.\nSee system logs and 'systemctl status ssh.service' for details.",
      exitCode: 1,
    });
    expect(s.execute("systemctl is-active ssh").stdout).toBe("active\n");
    s.execute("exit");
    expect(s.execute("systemctl restart cron")).toMatchObject({
      stderr: "Failed to restart cron.service: Access denied\nSee system logs and 'systemctl status cron.service' for details.",
      exitCode: 1,
    });
    expect(s.execute("systemctl status cron").stdout).toContain("     Loaded: loaded (/lib/systemd/system/cron.service; enabled; preset: enabled)\n");
  });

  it("ExecStartPre : un numéro réservé, jamais celui d'un processus vivant, même après relance", () => {
    const s = onWeb01(session(), "root");
    const pre = () => Number(/Process: (\d+) ExecStartPre/.exec(s.execute("systemctl status ssh").stdout)![1]);
    const alive = () => web01Of(s).processes!.map((p) => p.pid);
    expect(alive()).not.toContain(pre());
    s.execute("systemctl restart ssh");
    expect(alive()).not.toContain(pre());
    expect(pre()).toBeLessThan(web01Of(s).system!.units.ssh.mainPid!);
  });

  it("STOP sur le processus principal : le port ne répond plus jusqu'à CONT", () => {
    const s = onWeb01(session(), "root");
    s.execute("kill -STOP 608");
    s.execute("exit");
    expect(s.execute("curl -s http://10.10.0.10/").exitCode).toBe(7);
    onWeb01(s, "root");
    s.execute("kill -CONT 608");
    s.execute("exit");
    expect(s.execute("curl -s http://10.10.0.10/").exitCode).toBe(0);
  });

  it("ouvrier de nginx tué : le maître en relance un au pas suivant", () => {
    let now = T0.getTime();
    const s = onWeb01(makeSession(sysWorld(() => new Date(now))), "root");
    s.execute("kill 609");
    expect(s.execute("pgrep -f 'nginx: worker'").exitCode).toBe(1);
    now += 1000;
    const pid = Number(s.execute("pgrep -f 'nginx: worker'").stdout);
    expect(proc(web01Of(s), pid)).toMatchObject({ ppid: 608, user: "www-data", service: "nginx" });
    expect(pid).toBeGreaterThan(4300);
  });

  it("un service arrêté ne répond plus (ssh, nmap, curl) ; redémarré, il répond", () => {
    const s = onWeb01(session(), "root");
    expect(s.execute("systemctl stop ssh nginx")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(s.events.all()).toContainEqual({ type: "service_changed", host: "10.10.0.10", service: "ssh", action: "stop", state: "inactive" });
    expect(pids(web01Of(s))).not.toContain(600);
    const status = s.execute("systemctl status ssh");
    expect(status.exitCode).toBe(3);
    expect(status.stdout).toMatch(/^○ ssh\.service - OpenBSD Secure Shell server\n {5}Loaded: .*\n {5}Active: inactive \(dead\) since Thu 2026-12-10 13:32:00 UTC; now\n {3}Duration: 2d 7h 19min 53s\n/);
    expect(status.stdout).toContain("   Main PID: 600 (code=exited, status=0/SUCCESS)\n");
    s.execute("exit");
    expect(s.execute("ssh admin@10.10.0.10")).toMatchObject({ stderr: "ssh: connect to host 10.10.0.10 port 22: Connection refused", exitCode: 255 });
    expect(s.execute("nmap -p 22,80 10.10.0.10").stdout).toContain("22/tcp closed ssh\n80/tcp closed http\n");
    expect(s.execute("curl -s http://10.10.0.10/").exitCode).toBe(7);
    onWeb01(s, "root");
    s.execute("systemctl start ssh nginx");
    expect(s.events.all()).toContainEqual({ type: "service_changed", host: "10.10.0.10", service: "ssh", action: "start", state: "active" });
    s.execute("exit");
    expect(s.execute("nmap -p 22,80 10.10.0.10").stdout).toContain("22/tcp open  ssh\n80/tcp open  http\n");
    expect(s.execute("curl -s http://10.10.0.10/").exitCode).toBe(0);
    onWeb01(s, "root");
    const before = web01Of(s).system!.units.ssh.mainPid;
    s.execute("systemctl restart ssh");
    expect(web01Of(s).system!.units.ssh.mainPid).not.toBe(before);
    expect(s.events.all()).toContainEqual({ type: "service_changed", host: "10.10.0.10", service: "ssh", action: "restart", state: "active" });
    expect(s.execute("systemctl start nope")).toMatchObject({ stderr: "Failed to start nope.service: Unit nope.service not found.", exitCode: 5 });
  });

  it("bornes et formes non simulées", () => {
    const s = onWeb01(session(), "root");
    const units = Array.from({ length: 65 }, (_, i) => `u${i}`).join(" ");
    expect(s.execute(`systemctl status ${units}`)).toMatchObject({ stderr: "bash: /usr/bin/systemctl: Argument list too long", exitCode: 126 });
    expect(s.execute("systemctl list-units")).toMatchObject({ stderr: expect.stringContaining("(CyberLab)"), exitCode: 1 });
    expect(s.execute("systemctl start")).toMatchObject({ stderr: "Too few arguments.", exitCode: 1 });
  });
});

describe("ss, netstat", () => {
  const ssLine = (recv: string, send: string, local: string, port: string, peer: string, peerPort: string, process = "") => {
    const cols: [string, number, "l" | "r", string][] = [
      [recv, 9, "l", " "],
      [send, 9, "l", " "],
      [local, 17, "r", " "],
      [port, 6, "l", ""],
      [peer, 16, "r", " "],
      [peerPort, 6, "l", ""],
      [process, 9, "l", ""],
    ];
    return cols.map(([t, w, a, d]) => (a === "l" ? (d + t).padEnd(w) : d + t.padStart(w - d.length))).join("");
  };

  it("ss -tln : colonnes d'iproute2 (80 colonnes)", () => {
    const s = onWeb01(session());
    expect(s.execute("ss -tln").stdout).toBe(
      [
        "State   " + ssLine("Recv-Q", "Send-Q", "Local Address:", "Port", "Peer Address:", "Port", "Process"),
        "LISTEN  " + ssLine("0", "128", "0.0.0.0:", "22", "0.0.0.0:", "*"),
        "LISTEN  " + ssLine("0", "511", "0.0.0.0:", "80", "0.0.0.0:", "*"),
        "LISTEN  " + ssLine("0", "128", "[::]:", "22", "[::]:", "*"),
        "LISTEN  " + ssLine("0", "511", "[::]:", "80", "[::]:", "*"),
        "",
      ].join("\n"),
    );
    expect(s.execute("ss -tln").stdout.split("\n")[0]).toBe("State    Recv-Q   Send-Q     Local Address:Port     Peer Address:Port  Process  ");
  });

  it("ss -tlnp : processus visibles seulement pour root", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("ss -tlnp").stdout).not.toContain("users:");
    s.execute("exit");
    onWeb01(s, "root");
    const out = s.execute("ss -tlnp").stdout;
    expect(out).toContain('users:(("sshd",pid=600,fd=3))');
    expect(out).toContain('users:(("nginx",pid=609,fd=6),("nginx",pid=608,fd=6))');
    expect(out).toContain('users:(("sshd",pid=600,fd=4))');
    expect(s.execute("ss -tl").stdout).toContain("0.0.0.0:ssh");
  });

  it("connexion ssh établie, vue des deux côtés", () => {
    const s = sshWeb01(session());
    const remote = s.execute("ss -tn").stdout;
    expect(remote).toMatch(/ESTAB +0 +0 +10\.10\.0\.10:22 +10\.10\.0\.2:\d+ /);
    s.execute("exit");
    expect(s.execute("ss -tn").stdout).not.toContain("ESTAB");
    sshWeb01(s);
    s.execute("exit");
  });

  it("netstat -tlnp : root voit les programmes ; sinon la note de net-tools", () => {
    const s = onWeb01(session(), "root");
    const header = "Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name    ";
    const row = (proto: string, local: string, remote: string, prog: string) =>
      `${proto.padEnd(4)}  ${"0".padStart(6)} ${"0".padStart(6)} ${local.padEnd(23)} ${remote.padEnd(23)} ${"LISTEN".padEnd(11)} ${prog.padEnd(20)}`;
    expect(s.execute("netstat -tlnp")).toMatchObject({
      stdout: [
        "Active Internet connections (only servers)",
        header,
        row("tcp", "0.0.0.0:22", "0.0.0.0:*", "600/sshd: /usr/sbin"),
        row("tcp", "0.0.0.0:80", "0.0.0.0:*", "608/nginx: master p"),
        row("tcp6", ":::22", ":::*", "600/sshd: /usr/sbin"),
        row("tcp6", ":::80", ":::*", "608/nginx: master p"),
        "",
      ].join("\n"),
      stderr: "",
    });
    s.execute("exit");
    onWeb01(s, "admin");
    const r = s.execute("netstat -tlnp");
    expect(r.stderr).toBe("(Not all processes could be identified, non-owned process info\n will not be shown, you would have to be root to see it all.)");
    expect(r.stdout).toContain(row("tcp", "0.0.0.0:22", "0.0.0.0:*", "-"));
  });

  it("sans -t ni -u : sockets Unix non simulés", () => {
    const s = session();
    expect(s.execute("ss -lnp")).toMatchObject({ stderr: expect.stringContaining("(CyberLab)"), exitCode: 1 });
    expect(s.execute("netstat -lnp")).toMatchObject({ stderr: expect.stringContaining("(CyberLab)"), exitCode: 1 });
  });
});

describe("réseau local et système", () => {
  it("ip a : format d'iproute2", () => {
    const s = session();
    const i = ifaceOf(s.world.attacker);
    expect(s.execute("ip a").stdout).toBe(
      [
        "1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000",
        "    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00",
        "    inet 127.0.0.1/8 scope host lo",
        "       valid_lft forever preferred_lft forever",
        "    inet6 ::1/128 scope host ",
        "       valid_lft forever preferred_lft forever",
        "2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP group default qlen 1000",
        `    link/ether ${i.mac} brd ff:ff:ff:ff:ff:ff`,
        "    inet 10.10.0.2/24 brd 10.10.0.255 scope global eth0",
        "       valid_lft forever preferred_lft forever",
        `    inet6 ${i.linkLocal}/64 scope link `,
        "       valid_lft forever preferred_lft forever",
        "",
      ].join("\n"),
    );
    expect(i.mac).toMatch(/^08:00:27(:[0-9a-f]{2}){3}$/);
    expect(s.execute("ip addr show eth0").stdout.split("\n")[0]).toBe("2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP group default qlen 1000");
    expect(s.execute("ip r").stdout).toBe("default via 10.10.0.1 dev eth0 \n10.10.0.0/24 dev eth0 proto kernel scope link src 10.10.0.2 \n");
    expect(s.execute("ip neigh")).toMatchObject({ stderr: expect.stringContaining("(CyberLab)"), exitCode: 1 });
  });

  it("ifconfig", () => {
    const s = onWeb01(session());
    const out = s.execute("ifconfig").stdout;
    expect(out).toMatch(/^eth0: flags=4163<UP,BROADCAST,RUNNING,MULTICAST> {2}mtu 1500\n {8}inet 10\.10\.0\.10 {2}netmask 255\.255\.255\.0 {2}broadcast 10\.10\.0\.255\n/);
    expect(out).toContain("\n\nlo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536\n        inet 127.0.0.1  netmask 255.0.0.0\n");
    expect(out).toContain("        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0\n");
    expect(out.endsWith("\n\n")).toBe(true);
    expect(s.execute("ifconfig eth1")).toMatchObject({ stderr: "eth1: error fetching interface information: Device not found", exitCode: 1 });
  });

  it("uname, hostname, uptime", () => {
    const s = session();
    expect(s.execute("uname").stdout).toBe("Linux\n");
    expect(s.execute("uname -a").stdout).toBe("Linux kali 6.11.2-amd64 #1 SMP PREEMPT_DYNAMIC Kali 6.11.2-1kali1 (2024-10-15) x86_64 GNU/Linux\n");
    expect(s.execute("uname -r").stdout).toBe("6.11.2-amd64\n");
    expect(s.execute("uname -s -n -m").stdout).toBe("Linux kali x86_64\n");
    expect(s.execute("hostname").stdout).toBe("kali\n");
    expect(s.execute("hostname -I").stdout).toBe("10.10.0.2 \n");
    expect(s.execute("uptime").stdout).toBe(" 13:32:00 up 14 min,  1 user,  load average: 0.00, 0.00, 0.00\n");
    expect(s.execute("hostname neuf")).toMatchObject({ stderr: "hostname: you must be root to change the host name", exitCode: 1 });
    onWeb01(s);
    expect(s.execute("uname -a").stdout).toBe("Linux web01.test.local 5.15.0-91-generic #101-Ubuntu SMP Tue Nov 14 13:30:08 UTC 2023 x86_64 x86_64 x86_64 GNU/Linux\n");
    expect(s.execute("hostname -s").stdout).toBe("web01\n");
    expect(s.execute("uptime").stdout).toBe(" 13:32:00 up 2 days,  7:20,  1 user,  load average: 0.99, 0.89, 0.79\n");
    expect(s.execute("uptime -p").stdout).toBe("up 2 days, 7 hours, 20 minutes\n");
    expect(s.execute("uptime -s").stdout).toBe("2026-12-08 06:12:00\n");
  });

  it("who, w, last", () => {
    const s = sshWeb01(session());
    expect(s.execute("who").stdout).toBe("admin    pts/0        2026-12-10 13:32 (10.10.0.2)\n");
    const w = s.execute("w").stdout.split("\n");
    expect(w[1]).toBe("USER     TTY      FROM             LOGIN@   IDLE   JCPU   PCPU WHAT");
    expect(w[2]).toBe("admin    pts/0    10.10.0.2        13:32    0.00s  0.00s  0.00s w");
    s.execute("exit");
    sshWeb01(s);
    expect(s.execute("last").stdout).toBe(
      [
        "admin    pts/0        10.10.0.2        Thu Dec 10 13:32   still logged in",
        "admin    pts/0        10.10.0.2        Thu Dec 10 13:32 - 13:32  (00:00)",
        "reboot   system boot  5.15.0-91-generi Tue Dec  8 06:12   still running",
        "",
        "wtmp begins Tue Dec  8 06:12:00 2026",
        "",
      ].join("\n"),
    );
  });

  it("session déclarée par la mission (connexion d'hier) : who et w", () => {
    const admin: Proc = { pid: 4400, ppid: 1, user: "root", command: "-bash", tty: "pts/1", from: "203.0.113.7", startedAt: new Date("2026-12-09T02:14:00Z"), cpu: 0, mem: 0.2 };
    const w = sysWorld(() => T0);
    w.hosts[1].processes!.push(admin);
    const s = onWeb01(makeSession(w));
    expect(s.execute("who").stdout).toBe("root     pts/1        2026-12-09 02:14 (203.0.113.7)\nadmin    pts/0        2026-12-10 13:32 (10.10.0.2)\n");
    expect(s.execute("w").stdout.split("\n")[2]).toBe("root     pts/1    203.0.113.7      Wed02    0.00s  0.00s  0.00s -bash");
    expect(s.execute("uptime").stdout).toContain(" 2 users, ");
  });

  it("last : wtmp énorme lu en comptant le travail de la ligne", () => {
    const s = onWeb01(session());
    web01Of(s).vfs.mkdirp("/var/log");
    web01Of(s).vfs.write("/var/log/wtmp", "root pts/1 203.0.113.7 2026-12-09T02:14:00Z 2026-12-09T02:31:00Z\n".repeat(3500));
    const t = Date.now();
    const r = s.execute("for i in $(seq 1 400); do last -n 1 >/dev/null; done");
    expectQuick(Date.now() - t, 2000);
    expect(s.work.left).toBeLessThan(0);
    expect(r.stderr).toContain("(CyberLab) arrêt");
  });

  it("last lit aussi /var/log/wtmp (texte)", () => {
    const s = onWeb01(session());
    web01Of(s).vfs.mkdirp("/var/log");
    web01Of(s).vfs.write("/var/log/wtmp", "# user tty from login logout\nroot pts/1 203.0.113.7 2026-12-09T02:14:00Z 2026-12-09T02:31:00Z\n");
    const out = s.execute("last root").stdout;
    expect(out).toBe("root     pts/1        203.0.113.7      Wed Dec  9 02:14 - 02:31  (00:17)\n\nwtmp begins Wed Dec  9 02:14:00 2026\n");
  });
});

describe("crontab", () => {
  it("crontab -l : sa crontab ; sans crontab ; -u réservé à root", () => {
    const s = onWeb01(session(), "admin");
    expect(s.execute("crontab -l")).toMatchObject({ stdout: "# sauvegarde continue\n* * * * * /usr/local/bin/sync.sh\n", exitCode: 0 });
    expect(s.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.10", path: "/var/spool/cron/crontabs/admin" });
    // Le fichier lui-même reste illisible (0600) : crontab est setgid crontab.
    expect(s.execute("cat /var/spool/cron/crontabs/admin").stderr).toBe("cat: /var/spool/cron/crontabs/admin: Permission denied");
    expect(s.execute("crontab -u deploy -l")).toMatchObject({ stderr: "must be privileged to use -u", exitCode: 1 });
    s.execute("exit");
    expect(s.execute("crontab -l")).toMatchObject({ stdout: "", stderr: "no crontab for recrue", exitCode: 1 });
    onWeb01(s, "root");
    expect(s.execute("crontab -u admin -l").stdout).toContain("sync.sh");
  });

  it("installer depuis un fichier, refuser une ligne invalide, supprimer", () => {
    const s = session();
    s.execute("echo '*/10 * * * * /home/recrue/check.sh' > c.txt");
    expect(s.execute("crontab c.txt")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(s.execute("crontab -l").stdout).toBe("*/10 * * * * /home/recrue/check.sh\n");
    expect(s.events.all()).toContainEqual({ type: "file_created", host: "10.10.0.2", path: "/var/spool/cron/crontabs/recrue" });
    s.execute("echo 'toutes les minutes /bin/true' > bad.txt");
    expect(s.execute("crontab bad.txt")).toMatchObject({ stderr: '"bad.txt":1: bad minute\nerrors in crontab file, can\'t install.', exitCode: 1 });
    expect(s.execute("crontab -r")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(s.execute("crontab -l").stderr).toBe("no crontab for recrue");
    expect(s.execute("crontab -e")).toMatchObject({ stderr: expect.stringContaining("(CyberLab)"), exitCode: 1 });
  });
});

describe("which, type, commandes non simulées", () => {
  it("which suit PATH ; type distingue mots-clés, commandes internes et programmes", () => {
    const s = session();
    expect(s.execute("which ls").stdout).toBe("/usr/bin/ls\n");
    expect(s.execute("which ifconfig ps").stdout).toBe("/usr/sbin/ifconfig\n/usr/bin/ps\n");
    expect(s.execute("which -a ls").stdout).toBe("/usr/bin/ls\n/bin/ls\n");
    expect(s.execute("which cd")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("PATH=/nowhere which ls")).toMatchObject({ stdout: "", exitCode: 1 });
    expect(s.execute("type cd").stdout).toBe("cd is a shell builtin\n");
    expect(s.execute("type ls").stdout).toBe("ls is /usr/bin/ls\n");
    expect(s.execute("type for").stdout).toBe("for is a shell keyword\n");
    expect(s.execute("type -t echo kill ls").stdout).toBe("builtin\nbuiltin\nfile\n");
    expect(s.execute("type nope")).toMatchObject({ stderr: "bash: type: nope: not found", exitCode: 1 });
  });

  it("bornes : PATH immense (travail de la ligne), listes de ps trop longues", () => {
    const s = session();
    const r = s.execute("PATH=$(seq -s: 1 120000) which ls");
    expect(r).toMatchObject({ exitCode: 1 });
    expect(r.stderr).toContain("which: (CyberLab) arrêt");
    expect(s.execute("PATH=$(seq -s: 1 120000) type ls").stderr).toContain("type: (CyberLab) arrêt");
    expect(s.execute("ps -p $(seq -s, 1 5000)")).toMatchObject({ stderr: expect.stringContaining("(CyberLab)"), exitCode: 1 });
  });

  it("top, htop, watch, whereis, journalctl : message clair", () => {
    const s = session();
    for (const c of ["top", "htop", "watch ps", "whereis ls", "journalctl -u ssh"]) {
      const r = s.execute(c);
      expect(r.exitCode).toBe(1);
      expect(r.stderr).toContain("(CyberLab)");
    }
  });
});

describe("P7-R17 : un shell fermé arrête la commande et la ligne qui tournaient dedans", () => {
  /** kali : sudo -i (root), ssh admin@web01 ; avec `chain` : su - (root sur web01), ssh dba@db01. */
  function chained(chain: boolean) {
    const s = session();
    for (const l of ["sudo -i", "recrue", "ssh admin@10.10.0.10", "yes", "S3cret!"]) s.execute(l);
    expect(s.prompt()).toBe("admin@web01:~$ ");
    if (chain) {
      for (const l of ["su -", "toor", "ssh dba@10.10.0.20", "yes", "Db01-pass"]) s.execute(l);
      expect(s.prompt()).toBe("dba@db01:~$ ");
    }
    return { s, mark: s.events.all().length };
  }
  const after = (s: ReturnType<typeof makeSession>, mark: number) => s.events.all().slice(mark);
  const sensitive = (e: { type: string }) => ["file_read", "file_created", "file_modified", "file_deleted", "perm_changed", "service_changed"].includes(e.type);

  it("find … -o -exec kill -9 $$ : le shell root de kali ne lit pas /root/flag.txt de web01", () => {
    const { s, mark } = chained(false);
    const r = s.execute(String.raw`find /etc/passwd /etc/group -exec cat /root/flag.txt \; -o -exec kill -9 $$ \;`);
    expect(r.stdout).not.toContain("CYBERLAB{root}");
    expect(r.stdout).toContain("Connection to 10.10.0.10 closed.");
    expect(after(s, mark).filter((e) => e.type === "file_read")).toEqual([]);
    expect(s.prompt()).toBe("root@kali:~# ");
    expect(s.currentHost.ip).toBe("10.10.0.2");
  });

  it("su dans ssh dans su : find, pkill, xargs, boucle, liste et tube s'arrêtent avec la session de db01", () => {
    const db01 = (s: ReturnType<typeof makeSession>) => s.world.hosts[2];
    const lines = [
      String.raw`find /etc/passwd /etc/group -exec touch /root/pwned \; -o -exec kill -9 $$ \;`,
      String.raw`find /etc/passwd /etc/group -exec head -2 /etc/shadow \; -o -exec kill -9 $$ \;`,
      "pkill -9 -f 'sshd: dba@'; touch /root/pwned",
      "printf '%s\\n' $$ 600 | xargs -n1 kill -9",
      "for i in 1 2; do kill -9 $$; touch /root/pwned; systemctl stop ssh; done",
      "kill -9 $$; systemctl stop ssh; touch /root/pwned",
      "kill -9 $$ | cat; touch /root/pwned",
      "echo $(kill -9 $$) ; touch /root/pwned",
    ];
    for (const line of lines) {
      const { s, mark } = chained(true);
      const r = s.execute(line);
      expect(r.stdout + r.stderr, line).not.toContain("root:");
      expect(r.stdout, line).toContain("Connection to 10.10.0.20 closed");
      expect(after(s, mark).filter(sensitive), line).toEqual([]);
      for (const h of s.world.hosts) expect(h.vfs.lstat("/root/pwned"), line).toBeNull();
      expect(db01(s).system!.units.ssh.state, line).toBe("active");
      expect(s.world.hosts[1].system!.units.ssh.state, line).toBe("active");
      expect(s.prompt(), line).toBe("root@web01:~# ");
      expect(s.execute("whoami; hostname").stdout, line).toBe("root\nweb01.test.local\n");
    }
  });
});

describe("P7-R18 : toute commande tourne liée à un shell choisi explicitement", () => {
  /** kali, puis ssh admin@web01 (admin a droit à sudo sur web01) ; un secret de root sur kali. */
  function sudoSetup() {
    const w = makeSshWorld(sshPublicKey(TEST_PRIVATE_KEY)!, () => T0);
    w.hosts[1].vfs.write("/etc/sudoers", "root ALL=(ALL:ALL) ALL\nadmin ALL=(ALL:ALL) ALL\n");
    w.attacker.vfs.mkdirp("/root");
    w.attacker.vfs.write("/root/kali-secret", "KALI-ROOT-SECRET\n");
    const s = makeSession(w);
    for (const l of ["ssh admin@10.10.0.10", "yes", "S3cret!"]) s.execute(l);
    return s;
  }
  const R = String.raw;

  it("sudo après son mot de passe : la commande garde le shell où sudo a été tapé et s'arrête à sa fermeture", () => {
    for (const line of [
      R`sudo find /etc/passwd /etc/group -exec kill -9 $$ \; -o -exec touch /root/pwned \;`,
      R`sudo find /etc/passwd /etc/group -exec kill -9 $$ \; -o -exec cat /root/kali-secret /root/flag.txt \;`,
      R`sudo find /etc/passwd /etc/group -exec kill -9 $$ \; -o -exec systemctl stop ssh \;`,
      R`sudo find /etc/passwd /etc/group -exec kill -9 $$ \; -o -exec id \; -exec hostname \; -exec pwd \;`,
      R`sudo find /etc/passwd /etc/group -exec kill -9 $$ \; -o -print`,
    ]) {
      const s = sudoSetup();
      s.execute(line);
      const mark = s.events.all().length;
      const r = s.execute("S3cret!");
      const out = r.stdout + r.stderr;
      for (const leak of ["KALI-ROOT-SECRET", "CYBERLAB{root}", "uid=", "kali\n", "/etc/group"]) expect(out, line).not.toContain(leak);
      expect(r.stdout, line).toContain("Connection to 10.10.0.10 closed.");
      expect(s.events.all().slice(mark).filter((e) => e.type !== "command_run" && e.type !== "user_switched").map((e) => e.type), line).toEqual(["process_killed"]);
      for (const h of s.world.hosts) expect(h.vfs.lstat("/root/pwned"), line).toBeNull();
      expect(s.world.hosts[1].system!.units.ssh.state, line).toBe("active");
      expect(s.prompt(), line).toBe("recrue@kali:~$ ");
    }
  });

  it("sudo -u après son mot de passe : dossier et machine du shell où sudo a été tapé", () => {
    const s = sudoSetup();
    s.execute("cd /tmp");
    s.execute(R`sudo -u deploy find /etc/passwd -exec id -un \; -exec pwd \; -exec touch rel-file \;`);
    expect(s.execute("S3cret!").stdout).toBe("deploy\n/tmp\n");
    expect(s.world.hosts[1].vfs.lstat("/tmp/rel-file")).not.toBeNull();
    expect(s.world.attacker.vfs.lstat("/home/recrue/rel-file")).toBeNull();
    expect(s.world.attacker.vfs.lstat("/tmp/rel-file")).toBeNull();
  });

  it("chaque mode (ssh, su, sudo, ftp, Ctrl+C) agit lié au shell qui l'a ouvert (session stricte)", () => {
    const s = sudoSetup();
    expect(s.strictBinding).toBe(true);
    s.execute("su -");
    s.execute("toor");
    expect(s.prompt()).toBe("root@web01:~# ");
    s.execute("exit");
    s.execute("sudo -l");
    expect(s.execute("S3cret!").stdout).toContain("User admin may run the following commands on web01:");
    s.execute("sudo true");
    s.interrupt();
    s.execute("exit");
    const f = makeSession(makeFtpLike());
    f.execute("ftp 10.10.0.40");
    f.execute("anonymous");
    f.execute("");
    f.execute("ls");
    f.interrupt();
    f.execute("bye");
    expect(f.prompt()).toBe("recrue@kali:~$ ");
  });

  it("P7-R19 : sudo -i/-s, su et ssh ouvrent un shell seulement seuls sur leur ligne (une identité par ligne)", () => {
    const s = sudoSetup();
    s.execute("cd /tmp");
    s.execute("sudo true");
    s.execute("S3cret!");
    const depth = s.shellDepth;
    const lines: [string, string, string][] = [
      ['sudo -s; echo "USER=$USER" ~ $(whoami)', "sudo -s", "USER=admin /home/admin admin\n"],
      ["sudo -i; echo $USER $(pwd)", "sudo -i", "admin /tmp\n"],
      ["sudo -i; X=1; export Y=2; cd /etc", "sudo -i", ""],
      ["sudo -i && touch ~/where-tilde && echo > out-redir", "sudo -i", ""],
      ["echo x | sudo -s", "sudo -s", ""],
      ["sudo -u deploy -i > /dev/null", "sudo -i", ""],
    ];
    for (const [line, form, stdout] of lines) {
      const r = s.execute(line);
      expect(r.stderr, line).toBe(`(CyberLab) tape « sudo » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « ${form} ».`);
      expect(r.stdout, line).toBe(stdout);
      expect(s.shellDepth, line).toBe(depth);
      expect(s.prompt(), line).toMatch(/^admin@web01:/);
    }
    for (const p of ["/root/where-tilde", "/tmp/out-redir", "/home/admin/where-tilde"]) expect(s.world.hosts[1].vfs.lstat(p), p).toBeNull();
    s.execute("cd /tmp");
    expect(s.execute("echo $X; pwd").stdout).toBe("1\n/tmp\n");
    // Seul sur sa ligne : accepté.
    s.execute("sudo -i");
    expect(s.prompt()).toBe("root@web01:~# ");
    // root : su sans mot de passe, mais seul sur sa ligne lui aussi.
    expect(s.execute("su admin; whoami")).toMatchObject({ stdout: "root\n", stderr: expect.stringContaining("seule sur sa ligne") });
    expect(s.prompt()).toBe("root@web01:~# ");
  });

  it("P7-R19 : avec NOPASSWD, sudo d'une commande reste possible dans une liste ; sudo -i non", () => {
    const w = makeSshWorld(sshPublicKey(TEST_PRIVATE_KEY)!, () => T0);
    w.hosts[1].vfs.write("/etc/sudoers", "admin ALL=(ALL) NOPASSWD: ALL\n");
    const s = makeSession(w);
    for (const l of ["ssh admin@10.10.0.10", "yes", "S3cret!"]) s.execute(l);
    expect(s.execute("sudo id -un; whoami").stdout).toBe("root\nadmin\n");
    expect(s.execute("sudo -i; whoami")).toMatchObject({ stdout: "admin\n", stderr: expect.stringContaining("seule sur sa ligne") });
    expect(s.execute("printf '' | xargs sudo -s").stderr).toContain("seule sur sa ligne");
    expect(s.prompt()).toBe("admin@web01:~$ ");
    s.execute("sudo -i");
    expect(s.prompt()).toBe("root@web01:~# ");
  });

  it("identité lue hors de tout shell lié pendant une ligne : erreur interne en test, refus en production", () => {
    const strict = makeSession(sysWorld());
    const bad = {
      prompt: () => "> ",
      handle(_line: string, sess: ShellSession) {
        sess.popMode();
        (sess as unknown as { bound: unknown[] }).bound.length = 0;
        return modeOutput(`${sess.cred.user}\n`);
      },
    };
    strict.pushMode(bad);
    expect(() => strict.execute("x")).toThrow(UnboundShellError);
    const prod = new ShellSession({ world: sysWorld(), events: new EventLog(), registry: createDefaultRegistry() });
    prod.pushMode(bad);
    const r = prod.execute("x");
    expect(r).toMatchObject({ stdout: "", exitCode: 1 });
    expect(r.stderr).toContain("(CyberLab)");
    // Le programme interactif est retiré : le joueur retrouve son invite.
    expect(prod.inMode()).toBe(false);
    expect(prod.prompt()).toBe("recrue@kali:~$ ");
    const stuck = { ...bad, handle: (_l: string, sess: ShellSession) => ((sess as unknown as { bound: unknown[] }).bound.length = 0, modeOutput(sess.cred.user)) };
    prod.pushMode(stuck);
    expect(prod.execute("x").stderr).toContain("(CyberLab)");
    expect(prod.inMode()).toBe(false);
    prod.pushMode({ ...stuck, onInterrupt: () => ((prod as unknown as { bound: unknown[] }).bound.length = 0, modeOutput(prod.cred.user)) });
    const i = prod.interrupt();
    expect(i.stderr).toContain("(CyberLab)");
    expect(prod.inMode()).toBe(false);
  });

  it("un mode sans shell connu (jamais ouvert par pushMode) est une erreur interne", () => {
    const strict = makeSession(sysWorld());
    const modes = (strict as unknown as { modes: unknown[] }).modes;
    modes.push({ prompt: () => "> ", handle: () => modeOutput("x") });
    expect(() => strict.execute("x")).toThrow(UnboundShellError);
  });
});

