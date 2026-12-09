import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import type { Vfs } from "../../engine/world/vfs";
import { getMission } from "../index";

/**
 * Le serveur rejoue avec une horloge fixe (progress.ts), le navigateur avec l'heure réelle :
 * objectifs, chemins, indices et événements ne doivent jamais dépendre de l'horloge.
 */
const def = getMission("initiation")!;
const CLOCKS = [() => new Date("2026-01-01T00:00:00Z"), () => new Date("2031-07-15T13:47:12Z")];

const cmd = (line: string): RunAction => ({ type: "cmd", line });
const hint: RunAction = { type: "hint" };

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
    vfs,
  };
}

function replayBoth(actions: RunAction[], scrubDates = false) {
  const [a, b] = CLOCKS.map((clock) => snapshot(MissionRun.restore(def, actions, { clock, keepTranscript: false }), scrubDates));
  return { a, b };
}

const many = (f: string, n: number) => Array(n).fill(f).join(" ");

const SCENARIOS: Record<string, { actions: RunAction[]; scrubDates?: boolean; check?: (s: ReturnType<typeof snapshot>) => void }> = {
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
  for (const [name, { actions, scrubDates = false, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const { a, b } = replayBoth(actions, scrubDates);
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
});
