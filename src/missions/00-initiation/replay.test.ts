import { describe, expect, it } from "vitest";
import { fixHttp } from "../../engine/game/fix";
import { MissionRun } from "../../engine/game/missionRun";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import { createFtpService } from "../../engine/services/ftp";
import { createSshService } from "../../engine/services/ssh";
import { Vfs } from "../../engine/world/vfs";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { createInitiationWorld } from "./world";

/**
 * Navigateur et serveur partagent l'horloge simulée de la partie (départ `startedAt`), mais objectifs,
 * chemins, indices et événements ne lisent jamais l'horloge : rejouées sous deux horloges, les parties
 * d'exemple donnent les mêmes résultats (seules les dates affichées changent).
 */
const def = getMission("initiation")!;
const CLOCKS = [() => new Date("2026-01-01T00:00:00Z"), () => new Date("2031-07-15T13:47:12Z")];

const cmd = (line: string): RunAction => ({ type: "cmd", line });
const hint: RunAction = { type: "hint" };
const interrupt: RunAction = { type: "interrupt" };

/** Initiation avec des comptes SSH et une deuxième machine (sessions interactives, ssh imbriqué). */
const sshDef: MissionDefinition = {
  ...def,
  createWorld: (clock) => {
    const world = createInitiationWorld(clock);
    world.hosts[1].accounts.push({ user: "webadmin", password: "Pixel2024!" });
    world.hosts[1].vfs.mkdirp("/home/webadmin");
    world.hosts.push({
      ip: "10.10.0.20",
      hostname: "db01.studiopixel.local",
      os: "Ubuntu 20.04",
      up: true,
      vfs: Vfs.fromRecord({ "/home/dba/backup.sql": "-- sauvegarde\n" }),
      services: [createSshService("OpenSSH 8.2p1 Ubuntu 4ubuntu0.11 (Ubuntu Linux; protocol 2.0)")],
      accounts: [{ user: "dba", password: "Db-pass" }],
    });
    return world;
  },
};

/** Initiation avec un serveur FTP (10.10.0.30) : anonymes permis, comptes locaux permis. */
const ftpDef: MissionDefinition = {
  ...def,
  createWorld: (clock) => {
    const world = createInitiationWorld(clock);
    world.hosts.push({
      ip: "10.10.0.30",
      hostname: "ftp01.studiopixel.local",
      os: "Ubuntu 22.04",
      up: true,
      vfs: Vfs.fromRecord({
        "/etc/vsftpd.conf": "anonymous_enable=YES\nlocal_enable=YES\n",
        "/srv/ftp/notes.txt": "Rappel : sauvegarde du vendredi.\n",
        "/srv/ftp/pub/readme.txt": "Bienvenue\n",
        "/home/depot/rapport.txt": "rapport\n",
      }),
      services: [createFtpService()],
      accounts: [{ user: "depot", password: "Depot-2024" }],
    });
    return world;
  },
};

/**
 * Initiation avec une correction de test simplifiée (la vraie est testée par solution.test.ts) : l'identifiant
 * exposé ne doit plus fonctionner, la page d'accueil doit répondre. Le détail du test fonctionnel reprend l'en-tête
 * `Date` : il prouve que la vérification tourne à horloge fixe, quelle que soit celle de la partie.
 */
const USERS = "/etc/webapp/users.conf";
const fixDef: MissionDefinition = {
  ...def,
  correction: {
    files: [
      { host: "10.10.0.10", path: USERS, label: "Comptes", language: "text" },
      { host: "10.10.0.10", path: "/var/www/html/index.html", label: "Accueil", language: "html" },
    ],
    attacks: [
      {
        id: "identifiants-exposes",
        label: "Connexion avec webadmin / Pixel2024!",
        category: "Identifiants exposés",
        check: (world, events) => {
          const res = fixHttp(world, events, "10.10.0.10", {
            method: "POST",
            path: "/login",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: "user=webadmin&pass=Pixel2024%21",
          });
          return { passed: res?.status !== 200 };
        },
      },
    ],
    functional: [
      {
        id: "accueil",
        label: "La page d'accueil répond",
        category: "Site web",
        check: (world, events) => {
          const res = fixHttp(world, events, "10.10.0.10", { path: "/" });
          return { passed: res?.status === 200, detail: res?.headers.Date };
        },
      },
    ],
    hardening: [],
    explanation: "e",
    reference: [{ host: "10.10.0.10", path: USERS, content: "webadmin:Un-Mot-De-Passe-Long-2026\n" }],
  },
};

// Seules les dates affichées (bannière nmap, en-tête HTTP Date, ls -l) peuvent différer d'une horloge à l'autre.
const DATES = [
  /\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/g,
  /[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT/g,
  /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ \d]\d \d{2}:\d{2}/g,
];
const scrub = (s: string) => DATES.reduce((acc, re) => acc.replace(re, "<date>"), s);

function files(vfs: Vfs, dir = "/"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of vfs.list(dir)) {
    const abs = dir === "/" ? `/${name}` : `${dir}/${name}`;
    if (vfs.stat(abs) === "dir") Object.assign(out, files(vfs, abs));
    else out[abs] = vfs.read(abs);
  }
  return out;
}

function snapshot(run: MissionRun, scrubDates: boolean) {
  const vfs = Object.fromEntries(
    run.session.world.hosts.map((h) => {
      const f = files(h.vfs);
      return [h.ip, scrubDates ? Object.fromEntries(Object.entries(f).map(([k, v]) => [k, scrub(v)])) : f];
    }),
  );
  return {
    events: run.events.all(),
    objectives: run.objectives(),
    paths: run.pathsAchieved(),
    hintsUsed: run.hintsUsed(),
    progress: run.progress(),
    actions: run.actions(),
    prompt: run.session.prompt(),
    host: run.session.currentHost.ip,
    masked: run.session.inputMasked(),
    phase: run.phase(),
    fix: run.fixState(),
    fixEdits: run.fixEdits(),
    vfs,
  };
}

function replayBoth(actions: RunAction[], scrubDates = false, mission: MissionDefinition = def) {
  const [a, b] = CLOCKS.map((clock) => snapshot(MissionRun.restore(mission, actions, { clock, keepTranscript: false }), scrubDates));
  return { a, b };
}

const many = (f: string, n: number) => Array(n).fill(f).join(" ");

const SCENARIOS: Record<
  string,
  { actions: RunAction[]; scrubDates?: boolean; mission?: MissionDefinition; check?: (s: ReturnType<typeof snapshot>) => void }
> = {
  "solution de l'initiation (avec indices)": {
    actions: [
      hint,
      cmd("cat mission.txt"),
      cmd("nmap 10.10.0.10"),
      hint,
      hint,
      cmd("curl http://10.10.0.10/"),
      cmd('curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login'),
      cmd("submit CYBERLAB{premier_contact_reussi}"),
      hint,
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 5, total: 5, captured: true });
      expect(s.paths).toEqual(["commentaire-html"]);
      expect(s.hintsUsed).toBe(3);
    },
  },
  "commandes lourdes (nmap /24, grep, base64 en chaîne, sorties datées redirigées)": {
    actions: [
      cmd("nmap -p- 10.10.0.0/24 > scan.txt"),
      cmd("nmap -sV 10.10.0.10"),
      cmd("grep open scan.txt"),
      cmd("grep -c tcp scan.txt > count.txt"),
      cmd("curl -i http://10.10.0.10/ > page.txt"),
      cmd("ls -l / > racine.txt"),
      // Encodé : les dates ne seraient plus reconnaissables, on n'encode que des lignes sans date.
      cmd(`grep open scan.txt${" | base64".repeat(6)} > enc.txt`),
      cmd(`cat enc.txt${" | base64 -d".repeat(6)} > dec.txt`),
      cmd("grep -i pixel page.txt"),
    ],
    scrubDates: true,
    check: (s) => {
      const home = Object.values(s.vfs).find((f) => "/home/recrue/scan.txt" in f)!;
      expect(home["/home/recrue/scan.txt"]).toContain("<date>");
      expect(home["/home/recrue/dec.txt"]).toContain("80/tcp");
    },
  },
  "script réseau (appels enregistrés rejoués, jamais le code)": {
    actions: [
      cmd("cat mission.txt"),
      {
        type: "script",
        lang: "python",
        file: "attaque.py",
        calls: [
          { kind: "dns", host: "web01.studiopixel.local" },
          { kind: "tcp", host: "10.10.0.10", port: 22 },
          { kind: "tcp", host: "10.10.0.10", port: 80 },
          { kind: "tcp", host: "10.10.0.10", port: 80, send: "GET / HTTP/1.1\r\nHost: 10.10.0.10\r\n\r\n" },
          {
            kind: "http",
            host: "10.10.0.10",
            port: 80,
            method: "POST",
            path: "/login",
            headers: { Host: "10.10.0.10", "Content-Type": "application/x-www-form-urlencoded" },
            body: "user=webadmin&pass=Pixel2024%21",
          },
        ],
        stdout: "22 ouvert\n80 ouvert\n",
        stderr: "",
        exitCode: 0,
      },
      cmd("submit CYBERLAB{premier_contact_reussi}"),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 5, total: 5, captured: true });
      expect(s.paths).toEqual(["commentaire-html"]);
    },
  },
  "sessions interactives : ssh, mot de passe, Ctrl+C, ssh imbriqué, exit, nc": {
    mission: sshDef,
    actions: [
      cmd("ssh webadmin@10.10.0.10"),
      cmd("yes"),
      cmd("mauvais"),
      interrupt,
      cmd("ssh webadmin@10.10.0.10"),
      cmd(""),
      cmd("Pixel2024!"),
      cmd("cat /etc/webapp/users.conf"),
      cmd("ls -l / > racine.txt"),
      cmd("ssh dba@db01.studiopixel.local"),
      cmd("yes"),
      cmd("Db-pass"),
      cmd("ls"),
      cmd("exit"),
      cmd("ssh dba@db01.studiopixel.local"),
      interrupt,
      cmd("exit"),
      cmd("exit"),
      cmd("nc -zv 10.10.0.10 20-25"),
      cmd("ssh webadmin@10.10.0.10"),
    ],
    scrubDates: true,
    check: (s) => {
      expect(s.events.filter((e) => e.type === "login_success")).toEqual([
        { type: "login_success", host: "10.10.0.10", service: "ssh", user: "webadmin", method: "password" },
        { type: "login_success", host: "10.10.0.20", service: "ssh", user: "dba", method: "password" },
      ]);
      expect(s.events).toContainEqual({ type: "file_read", host: "10.10.0.10", path: "/etc/webapp/users.conf" });
      expect(s.vfs["10.10.0.2"]["/home/recrue/.ssh/known_hosts"]).toMatch(/^10\.10\.0\.10 ssh-ed25519 /);
      expect(s.vfs["10.10.0.10"]["/home/webadmin/.ssh/known_hosts"]).toMatch(/^db01\.studiopixel\.local ssh-ed25519 /);
      expect(s.vfs["10.10.0.10"]["/home/webadmin/racine.txt"]).toContain("<date>");
      // Dernière ligne : hôte connu, mot de passe demandé (saisie masquée) depuis kali.
      expect(s).toMatchObject({ host: "10.10.0.2", prompt: "webadmin@10.10.0.10's password: ", masked: true });
      expect(s.actions.filter((a) => a.type === "interrupt")).toHaveLength(2);
    },
  },
  "sessions ftp : anonyme, ls, get, cd, Ctrl+C, compte local, put refusé, bye": {
    mission: ftpDef,
    actions: [
      cmd("ftp 10.10.0.30"),
      cmd("anonymous"),
      cmd("moi@kali"),
      cmd("ls"),
      cmd("get notes.txt"),
      cmd("cd pub"),
      cmd("ls -a"),
      cmd("cd /etc"),
      cmd("put mission.txt"),
      cmd("bye"),
      cmd("ftp 10.10.0.30"),
      cmd("depot"),
      cmd("faux"),
      cmd("user depot"),
      interrupt,
      cmd("user depot"),
      cmd("Depot-2024"),
      cmd("pwd"),
      cmd("get rapport.txt copie.txt"),
      interrupt,
      cmd("quit"),
      cmd("nc -nv 10.10.0.30 21"),
      cmd("ftp 10.10.0.30"),
      cmd("depot"),
      interrupt,
      cmd("ftp 10.10.0.30"),
      cmd("depot"),
    ],
    scrubDates: true,
    check: (s) => {
      expect(s.events.filter((e) => e.type === "login_success")).toEqual([
        { type: "login_success", host: "10.10.0.30", service: "ftp", user: "anonymous" },
        { type: "login_success", host: "10.10.0.30", service: "ftp", user: "depot" },
      ]);
      expect(s.events).toContainEqual({ type: "file_read", host: "10.10.0.30", path: "/srv/ftp/notes.txt" });
      expect(s.events).toContainEqual({ type: "file_read", host: "10.10.0.30", path: "/home/depot/rapport.txt" });
      expect(s.vfs["10.10.0.2"]["/home/recrue/notes.txt"]).toBe("Rappel : sauvegarde du vendredi.\n");
      expect(s.vfs["10.10.0.2"]["/home/recrue/copie.txt"]).toBe("rapport\n");
      // Dernière ligne : mot de passe de depot demandé, saisie masquée.
      expect(s).toMatchObject({ host: "10.10.0.2", prompt: "Password: ", masked: true });
    },
  },
  "phase de correction : modifications, vérifications, révélation (horloge fixe de la vérification)": {
    mission: fixDef,
    actions: [
      { type: "fix-check" }, // avant la capture : écartée
      cmd("curl http://10.10.0.10/"),
      cmd('curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login'),
      cmd("submit CYBERLAB{premier_contact_reussi}"),
      { type: "fix-check" },
      { type: "fix-edit", host: "10.10.0.10", path: "/var/www/html/index.html", content: "<h1>Studio Pixel</h1>\n" },
      { type: "fix-check" }, // identifiant toujours valable : refusée
      { type: "fix-reveal" },
      { type: "fix-edit", host: "10.10.0.10", path: USERS, content: "webadmin:Un-Mot-De-Passe-Long-2026\n" },
      { type: "fix-edit", host: "10.10.0.10", path: "/etc/passwd", content: "" }, // hors liste : écartée
      { type: "fix-check" },
      cmd('curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login'),
    ],
    scrubDates: true,
    check: (s) => {
      expect(s.phase).toBe("fixed");
      expect(s.fix).toMatchObject({ validated: true, revealed: true, revealedBeforeValidation: true, hardening: 0 });
      expect(s.fix.lastReport?.functional[0]).toMatchObject({ passed: true, detail: "Thu, 01 Jan 2026 00:00:00 GMT" });
      expect(s.actions.map((a) => a.type)).toEqual([
        "cmd", "cmd", "cmd", "fix-check", "fix-edit", "fix-check", "fix-reveal", "fix-edit", "fix-check", "cmd",
      ]);
      // La correction ne modifie pas le monde de la partie : l'ancien identifiant y fonctionne encore.
      expect(s.events.filter((e) => e.type === "login_success")).toHaveLength(2);
    },
  },
  "redirections près des plafonds (taille de fichier et capacité de l'hôte)": {
    actions: [
      cmd(`echo ${"x".repeat(480)} > a`),
      cmd(`cat ${many("a", 64)} > b`),
      cmd(`cat ${many("b", 8)} > c`),
      cmd("cat c c > trop"),
      cmd("cat c >> c"),
      ...Array.from({ length: 17 }, (_, i) => cmd(`cat c > copie${i}`)),
      cmd("echo fin >> a"),
    ],
  },
};

describe("rejeu indépendant de l'horloge", () => {
  for (const [name, { actions, scrubDates = false, mission, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const { a, b } = replayBoth(actions, scrubDates, mission);
      expect(b).toEqual(a);
      check?.(a);
    });
  }

  it("les plafonds sont bien atteints dans le scénario des redirections", () => {
    const run = MissionRun.restore(def, SCENARIOS["redirections près des plafonds (taille de fichier et capacité de l'hôte)"].actions, {
      clock: CLOCKS[1],
    });
    const errors = run.transcript().filter((e) => e.output.stderr.includes("No space left on device"));
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });

  it("sessions ftp : le rejeu serveur (keepTranscript:false) donne le même état, sans mot de passe dans le transcript", () => {
    const { actions } = SCENARIOS["sessions ftp : anonyme, ls, get, cd, Ctrl+C, compte local, put refusé, bye"];
    const played = new MissionRun(ftpDef, { clock: CLOCKS[0] });
    for (const a of actions) {
      if (a.type === "cmd") played.execute(a.line);
      else if (a.type === "interrupt") played.interrupt();
    }
    expect(played.actions()).toEqual(actions);
    const server = MissionRun.restore(ftpDef, actions, { clock: CLOCKS[1], keepTranscript: false });
    expect(snapshot(server, true)).toEqual(snapshot(played, true));
    const lines = played.transcript().map((e) => e.line);
    expect(lines).not.toContain("moi@kali");
    expect(lines).not.toContain("Depot-2024");
    expect(lines).toContain("get notes.txt");
  });

  it("sessions interactives : le rejeu serveur (keepTranscript:false) donne le même état que la partie jouée", () => {
    const { actions } = SCENARIOS["sessions interactives : ssh, mot de passe, Ctrl+C, ssh imbriqué, exit, nc"];
    const played = new MissionRun(sshDef, { clock: CLOCKS[0] });
    for (const a of actions) {
      if (a.type === "cmd") played.execute(a.line);
      else if (a.type === "interrupt") played.interrupt();
    }
    expect(played.actions()).toEqual(actions);
    const server = MissionRun.restore(sshDef, actions, { clock: CLOCKS[1], keepTranscript: false });
    expect(snapshot(server, true)).toEqual(snapshot(played, true));
    // Mots de passe tapés : jamais dans le transcript (le fichier lu par cat, lui, contient celui de webadmin).
    const typed = played.transcript().filter((e) => e.prompt.endsWith("'s password: "));
    // « mauvais », Ctrl+C, ligne vide, « Pixel2024! », « Db-pass », Ctrl+C.
    expect(typed.map((e) => e.line)).toEqual(["", "^C", "", "", "", "^C"]);
    expect(played.transcript().map((e) => e.line)).not.toContain("Db-pass");
    expect(played.transcript().map((e) => e.line)).not.toContain("Pixel2024!");
  });
});
