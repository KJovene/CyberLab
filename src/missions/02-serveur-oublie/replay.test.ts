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
const def = getMission("serveur-oublie")!;
const CLOCKS = [() => new Date("2026-01-01T00:00:00Z"), () => new Date("2031-07-15T13:47:12Z")];
const cmd = (line: string): RunAction => ({ type: "cmd", line });
const interrupt: RunAction = { type: "interrupt" };

// Dates affichées : nmap, `ls -l` (enregistrées dans des fichiers).
const DATES = [/\d{4}-\d{2}-\d{2} \d{2}:\d{2}( UTC)?/g, /[A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}/g];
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
    prompt: run.session.prompt(),
    vfs: Object.fromEntries(run.session.world.hosts.map((h) => [h.ip, files(h.vfs)])),
  };
}

const replay = (actions: RunAction[]) =>
  CLOCKS.map((clock) => snapshot(MissionRun.restore(def, actions, { clock, keepTranscript: false })));

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReturnType<typeof snapshot>) => void }> = {
  "clé FTP : ftp anonyme, get, ssh -i, cat, exit, puis correction validée": {
    actions: [
      { type: "hint" },
      cmd("nmap -sV 10.10.3.10 > scan.txt"),
      cmd("ftp 10.10.3.10"),
      cmd("anonymous"),
      cmd("moi@kali"),
      cmd("ls"),
      cmd("cd pub"),
      cmd("get notes-migration.txt"),
      cmd("cd old"),
      cmd("get deploy_id_ed25519"),
      cmd("bye"),
      cmd("ssh -i deploy_id_ed25519 deploy@10.10.3.10"),
      cmd("yes"),
      cmd("ls -la > liste.txt"),
      cmd("cat flag.txt"),
      cmd("exit"),
      cmd("submit CYBERLAB{cle_sous_le_paillasson}"),
      ...def.correction!.reference.map((e): RunAction => ({ type: "fix-edit", ...e })),
      { type: "fix-check" },
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 6, total: 6, captured: true });
      expect(s.paths).toEqual(["cle-ftp"]);
      expect(s.phase).toBe("fixed");
      expect(s.fix).toMatchObject({ validated: true, hardening: 2 });
      expect(s.prompt).toBe("recrue@kali:~$ ");
      expect(s.vfs["10.10.3.2"]["/home/recrue/deploy_id_ed25519"]).toContain("BEGIN OPENSSH PRIVATE KEY");
      expect(s.vfs["10.10.3.2"]["/home/recrue/scan.txt"]).toContain("<date>");
      expect(s.vfs["10.10.3.10"]["/home/deploy/liste.txt"]).toContain("<date> flag.txt");
    },
  },
  "mot de passe : Ctrl+C pendant la connexion ftp, échec, puis SSH par mot de passe": {
    actions: [
      cmd("ftp srv-sauvegarde.local"),
      interrupt,
      cmd("ftp 10.10.3.10"),
      cmd("anonymous"),
      cmd("x"),
      cmd("get pub/notes-migration.txt"),
      cmd("quit"),
      cmd("grep Deploy notes-migration.txt"),
      cmd("ssh deploy@srv-sauvegarde.local"),
      cmd("yes"),
      cmd("Deploy2022!"),
      cmd("Deploy2023!"),
      cmd("cat flag.txt"),
      cmd("submit CYBERLAB{cle_sous_le_paillasson}"),
    ],
    check: (s) => {
      expect(s.paths).toEqual(["mot-de-passe-devine"]);
      expect(s.phase).toBe("captured");
      expect(s.events.filter((e) => e.type === "login_success")).toEqual([
        { type: "login_success", host: "10.10.3.10", service: "ftp", user: "anonymous" },
        { type: "login_success", host: "10.10.3.10", service: "ssh", user: "deploy", method: "password" },
      ]);
      // Toujours connecté au serveur.
      expect(s.prompt).toBe("deploy@srv-sauvegarde:~$ ");
    },
  },
};

describe("serveur oublié : rejeu indépendant de l'horloge", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replay(actions);
      expect(b).toEqual(a);
      check(a);
    });
  }
});
