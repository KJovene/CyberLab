import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import type { Vfs } from "../../engine/world/vfs";
import { getMission } from "../index";

/**
 * Navigateur et serveur partagent l'horloge simulée de la partie (départ `startedAt`), mais objectifs,
 * chemins et vérification de la correction ne lisent jamais l'horloge : rejouées sous deux horloges, les
 * parties d'exemple donnent les mêmes résultats (seules les dates affichées changent).
 */
const def = getMission("boulangerie")!;
const CLOCKS = [() => new Date("2026-01-01T00:00:00Z"), () => new Date("2031-07-15T13:47:12Z")];
const cmd = (line: string): RunAction => ({ type: "cmd", line });

// Dates affichées : nmap, en-tête HTTP Date, colonne « Last modified » de la liste Apache.
const DATES = [
  /\d{4}-\d{2}-\d{2} \d{2}:\d{2}( UTC)?/g,
  /[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT/g,
];
const scrub = (s: string) => DATES.reduce((acc, re) => acc.replace(re, "<date>"), s);

function files(vfs: Vfs, dir = "/"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of vfs.list(dir)) {
    const abs = dir === "/" ? `/${name}` : `${dir}/${name}`;
    if (vfs.stat(abs) === "dir") Object.assign(out, files(vfs, abs));
    else out[abs] = scrub(vfs.read(abs));
  }
  return out;
}

function snapshot(run: MissionRun) {
  return {
    events: run.events.all(),
    objectives: run.objectives(),
    paths: run.pathsAchieved(),
    hintsUsed: run.hintsUsed(),
    progress: run.progress(),
    phase: run.phase(),
    fix: run.fixState(),
    vfs: Object.fromEntries(run.session.world.hosts.map((h) => [h.ip, files(h.vfs)])),
  };
}

const replay = (actions: RunAction[]) =>
  CLOCKS.map((clock) => snapshot(MissionRun.restore(def, actions, { clock, keepTranscript: false })));

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReturnType<typeof snapshot>) => void }> = {
  "deux chemins, indices, liste Apache enregistrée dans un fichier": {
    actions: [
      { type: "hint" },
      cmd("nmap -sV 10.10.1.10 > scan.txt"),
      cmd("curl http://10.10.1.10/"),
      cmd("curl http://10.10.1.10/robots.txt"),
      cmd("curl http://10.10.1.10/gestion/"),
      cmd("curl -i http://www.boulangerie-martin.local/sauvegardes/ > liste.html"),
      cmd("grep -o site-config.bak liste.html"),
      cmd("curl http://10.10.1.10/sauvegardes/site-config.bak"),
      cmd('curl -d "identifiant=martin&motdepasse=Chouquette1987" http://10.10.1.10/gestion/connexion.php'),
      cmd("curl http://10.10.1.10/gestion/LISEZMOI.txt"),
      cmd('curl -d "identifiant=admin&motdepasse=admin123" http://10.10.1.10/gestion/connexion.php'),
      cmd("submit CYBERLAB{fournil_grand_ouvert}"),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 6, total: 6, captured: true });
      expect(s.paths).toEqual(["identifiants-par-defaut", "sauvegarde-exposee"]);
      expect(s.vfs["10.10.1.2"]["/home/recrue/liste.html"]).toContain("<date>");
    },
  },
  "script fetch (appels enregistrés) puis correction validée": {
    actions: [
      {
        type: "script",
        lang: "js",
        file: "boulangerie.js",
        calls: [
          { kind: "http", host: "10.10.1.10", port: 80, method: "GET", path: "/sauvegardes/site-config.bak", headers: { Host: "10.10.1.10" }, body: "" },
          {
            kind: "http",
            host: "10.10.1.10",
            port: 80,
            method: "POST",
            path: "/gestion/connexion.php",
            headers: { Host: "10.10.1.10", "Content-Type": "application/x-www-form-urlencoded" },
            body: "identifiant=admin&motdepasse=admin123",
          },
        ],
        stdout: "",
        stderr: "",
        exitCode: 0,
      },
      cmd("submit CYBERLAB{fournil_grand_ouvert}"),
      ...def.correction!.reference.map((e): RunAction => ({ type: "fix-edit", ...e })),
      { type: "fix-check" },
    ],
    check: (s) => {
      expect(s.paths).toEqual(["sauvegarde-exposee"]);
      expect(s.phase).toBe("fixed");
      expect(s.fix).toMatchObject({ validated: true, hardening: 3 });
    },
  },
};

describe("boulangerie : rejeu indépendant de l'horloge", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replay(actions);
      expect(b).toEqual(a);
      check(a);
    });
  }
});
