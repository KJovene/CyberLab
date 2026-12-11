import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { cmd, hint, REPLAY_CLOCKS, replayUnderClocks, type ReplaySnapshot } from "../shared/replayKit";

/**
 * Les journaux couvrent les 24 heures qui précèdent la partie : sous deux horloges, seules leurs dates
 * changent. Classements, événements, objectifs et chemins sont identiques.
 */
const def = getMission("linux-journaux")!;
const IP = "198.51.100.73";
const HOME = "/home/recrue";
const IP_FIELD = "awk '{print $(NF-3)}'";

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReplaySnapshot) => void }> = {
  "un seul tube, avec indices et Ctrl+C": {
    actions: [
      cmd("cat ticket.txt"),
      hint,
      cmd("tail -n 20 /var/log/auth.log"),
      { type: "interrupt" },
      cmd(`grep "Failed password" /var/log/auth.log | ${IP_FIELD} | sort | uniq -c | sort -rn | head -5`),
      cmd(`grep "Failed password" /var/log/auth.log | ${IP_FIELD} | sort | uniq -c | sort -rn > classement.txt`),
      cmd(`grep -n ${IP} inventaire.txt`),
      cmd(`submit ${IP}`),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 5, total: 5, captured: true });
      expect(s.paths).toEqual(["tube-direct"]);
      expect(s.hintsUsed).toBe(1);
    },
  },
  "par étapes : fichiers intermédiaires (lignes datées, classement), mauvaise réponse d'abord": {
    actions: [
      cmd('grep "Failed password" /var/log/auth.log > echecs.txt'),
      cmd("head -n 2 echecs.txt > debut.txt"),
      cmd(`${IP_FIELD} echecs.txt | sort | uniq -c | sort -rn > classement.txt`),
      cmd("submit 203.0.113.18"),
      cmd("head -1 classement.txt"),
      cmd("cat inventaire.txt"),
      cmd(`submit ${IP}`),
    ],
    check: (s) => {
      expect(s.paths).toEqual(["fichier-intermediaire"]);
      const home = s.vfs["10.10.11.10"];
      expect(home[`${HOME}/classement.txt`].split("\n")[0].trim()).toBe(`112 ${IP}`);
      expect(home[`${HOME}/debut.txt`]).toMatch(/^<date> srv-web sshd\[\d+\]: Failed password for /);
      expect(s.events.filter((e) => e.type === "flag_submitted")).toEqual([
        { type: "flag_submitted", correct: false },
        { type: "flag_submitted", correct: true },
      ]);
    },
  },
};

describe("les journaux du serveur : rejeu indépendant de l'horloge", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replayUnderClocks(def, actions);
      expect(b).toEqual(a);
      check(a);
    });
  }

  it("restore redonne la même partie que le jeu en direct", () => {
    const live = new MissionRun(def, { clock: REPLAY_CLOCKS[0] });
    for (const a of SCENARIOS["par étapes : fichiers intermédiaires (lignes datées, classement), mauvaise réponse d'abord"].actions) {
      if (a.type === "cmd") live.execute(a.line);
    }
    const restored = MissionRun.restore(def, live.actions(), { clock: REPLAY_CLOCKS[0] });
    expect(restored.events.all()).toEqual(live.events.all());
    expect(restored.pathsAchieved()).toEqual(["fichier-intermediaire"]);
  });
});
