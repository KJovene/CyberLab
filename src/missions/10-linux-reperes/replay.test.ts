import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { cmd, hint, REPLAY_CLOCKS, replayUnderClocks, type ReplaySnapshot } from "../shared/replayKit";

/**
 * Les dates des fichiers sont posées par rapport au début de la partie : `find -mtime` trouve les mêmes
 * fichiers sous n'importe quelle horloge, et la partie se rejoue à l'identique (aux dates affichées près).
 */
const def = getMission("linux-reperes")!;
const FLAG = "CYBERLAB{passation_retrouvee}";
const HOME = "/home/recrue";

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReplaySnapshot) => void }> = {
  "par la date : find -mtime enregistré dans un fichier, indices, ls -la daté": {
    actions: [
      hint,
      cmd("cat bienvenue.txt"),
      cmd("ls -la > liste.txt"),
      cmd("cat .consignes"),
      cmd("find ~/archives -size +100k -delete"),
      cmd("find ~/archives -type f -mtime -2 > recents.txt"),
      cmd("cat $(cat recents.txt)"),
      hint,
      cmd(`submit ${FLAG}`),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 5, total: 5, captured: true });
      expect(s.paths).toEqual(["par-date"]);
      expect(s.hintsUsed).toBe(2);
      expect(s.vfs["10.10.10.10"][`${HOME}/recents.txt`]).toBe(`${HOME}/archives/2025/reunions/compte-rendu-12.txt\n`);
      expect(s.vfs["10.10.10.10"][`${HOME}/liste.txt`]).toContain("<date> .consignes");
      expect(s.vfs["10.10.10.10"][`${HOME}/archives/2023/exports/export-complet-2023.csv`]).toBeUndefined();
    },
  },
  "par le nom : cd, find -name -exec cat, rm, puis grep -r (le premier fichier lu compte)": {
    actions: [
      cmd("cd archives"),
      cmd('find . -name "*passation*" -exec cat {} \\;'),
      cmd("rm 2023/exports/export-complet-2023.csv"),
      cmd("grep -rl CYBERLAB ~ > ~/trouves.txt"),
      cmd(`submit ${FLAG}`),
    ],
    check: (s) => {
      expect(s.paths).toEqual(["par-nom"]);
      // grep -r ~ lit tout le dossier personnel, mot de bienvenue et consignes compris.
      expect(s.objectives.every((o) => o.done)).toBe(true);
      expect(s.prompt).toBe("recrue@poste-admin:~/archives$ ");
    },
  },
};

describe("premiers pas sur le poste : rejeu indépendant de l'horloge", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replayUnderClocks(def, actions);
      expect(b).toEqual(a);
      check(a);
    });
  }

  it("restore redonne la même partie que le jeu en direct", () => {
    const live = new MissionRun(def, { clock: REPLAY_CLOCKS[1] });
    for (const a of SCENARIOS["par le nom : cd, find -name -exec cat, rm, puis grep -r (le premier fichier lu compte)"].actions) {
      if (a.type === "cmd") live.execute(a.line);
    }
    const restored = MissionRun.restore(def, live.actions(), { clock: REPLAY_CLOCKS[1] });
    expect(restored.events.all()).toEqual(live.events.all());
    expect(restored.pathsAchieved()).toEqual(live.pathsAchieved());
  });
});
