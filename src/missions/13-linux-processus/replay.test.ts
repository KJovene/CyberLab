import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { cmd, hint, REPLAY_STARTS, replayUnderStarts, type ReplaySnapshot } from "../shared/replayKit";

/**
 * Les relances de cron dépendent des pas de l'horloge simulée (un par action) : rejouée à partir de deux dates
 * très différentes, une partie donne les mêmes processus relancés, les mêmes événements, pages et chemins.
 */
const def = getMission("linux-processus")!;
const FLAG = "CYBERLAB{processeur_enfin_libre}";
const CRON = "/etc/cron.d/miniatures";
const PAGE = "curl http://srv-rendu:8080/";

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReplaySnapshot) => void }> = {
  "tuer d'abord : il revient, mot de passe faux puis juste, pages enregistrées avant et après": {
    actions: [
      cmd("cat ticket.txt"),
      cmd(`${PAGE} > avant.txt`),
      cmd("ps aux | sort -k3 -rn | head -3"),
      cmd("kill $(pgrep -f miniatures.sh)"),
      cmd("ps -ef | grep miniatures"),
      hint,
      cmd("systemctl status cron"),
      cmd(`cat ${CRON}`),
      cmd(`sudo rm ${CRON}`),
      cmd("mauvais"),
      cmd(`sudo rm ${CRON}`),
      cmd("recrue"),
      cmd("pkill -9 -f miniatures.sh"),
      cmd("ss -tln"),
      cmd("curl -s localhost:7070 > rendu.txt"),
      cmd(`${PAGE} > apres.txt`),
      cmd(`submit ${FLAG}`),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 6, total: 6, captured: true });
      expect(s.paths).toEqual(["tuer-d-abord"]);
      const files = s.vfs["10.10.13.10"];
      expect(files["/home/recrue/avant.txt"]).toContain("État : 1 alerte critique.");
      expect(files["/home/recrue/apres.txt"]).toContain(`Code de clôture du ticket : ${FLAG}`);
      expect(files[CRON]).toBeUndefined();
      expect(files["/home/recrue/rendu.txt"]).toContain("État : rendu en cours");
      expect(s.events.filter((e) => e.type === "process_killed" || e.type === "process_respawned").map((e) => e.type)).toEqual([
        "process_killed",
        "process_respawned",
        "process_killed",
      ]);
    },
  },
  "cron d'abord : Ctrl+C à l'invite du mot de passe, chemin relatif refusé, puis chemin complet": {
    actions: [
      cmd("grep -r miniatures /etc/cron.d /etc/crontab"),
      cmd("cd /etc/cron.d"),
      cmd("sudo rm miniatures"),
      { type: "interrupt" },
      cmd("sudo rm -f miniatures"),
      cmd("recrue"),
      cmd(`sudo rm -f ${CRON}`),
      cmd("pkill -f miniatures.sh"),
      cmd("pgrep -f miniatures.sh"),
      cmd("sudo ss -tlnp"),
      cmd("curl http://localhost:7070/"),
      cmd("curl localhost:8080"),
      cmd(`submit ${FLAG}`),
    ],
    check: (s) => {
      expect(s.paths).toEqual(["cron-d-abord"]);
      expect(s.objectives.filter((o) => !o.done).map((o) => o.id)).toEqual([]);
      expect(s.prompt).toBe("recrue@srv-rendu:/etc/cron.d$ ");
      expect(s.events.some((e) => e.type === "process_respawned")).toBe(false);
    },
  },
};

describe("processus et services : rejeu indépendant de la date de départ", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replayUnderStarts(def, actions);
      expect(b).toEqual(a);
      check(a);
    });
  }

  it("restore redonne la même partie que le jeu en direct (relances et invite du mot de passe comprises)", () => {
    const live = new MissionRun(def, { startedAt: REPLAY_STARTS[1] });
    for (const a of SCENARIOS["tuer d'abord : il revient, mot de passe faux puis juste, pages enregistrées avant et après"].actions) {
      if (a.type === "cmd") live.execute(a.line);
      else if (a.type === "hint") live.requestHint();
    }
    const restored = MissionRun.restore(def, live.actions(), { startedAt: REPLAY_STARTS[1] });
    expect(restored.events.all()).toEqual(live.events.all());
    expect(restored.progress()).toEqual({ done: 6, total: 6, captured: true });
  });
});
