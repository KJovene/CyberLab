import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { cmd, hint, REPLAY_CLOCKS, replayUnderClocks, type ReplaySnapshot } from "../shared/replayKit";

/**
 * La supervision relit l'état du serveur à chaque visite : rejouée sous deux horloges, une partie donne les
 * mêmes droits, les mêmes pages enregistrées, les mêmes événements et les mêmes chemins.
 */
const def = getMission("linux-droits")!;
const FLAG = "CYBERLAB{droits_bien_refermes}";
const SECRETS = "/srv/appli/config/secrets.env";
const SCRIPT = "/opt/sauvegarde/sauvegarde.sh";
const PAGE = "curl http://srv-partage:8080/";

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReplaySnapshot) => void }> = {
  "propriétaire : mot de passe faux puis juste, pages enregistrées avant et après": {
    actions: [
      cmd("cat ticket.txt"),
      cmd(`${PAGE} > avant.txt`),
      cmd(`sudo chown appli ${SECRETS}`),
      cmd("mauvais"),
      cmd(`sudo chown appli ${SECRETS}`),
      cmd("recrue"),
      cmd(`sudo chmod 600 ${SECRETS}`),
      hint,
      cmd(`sudo chmod 755 ${SCRIPT}`),
      cmd(`sudo -u appli cat ${SECRETS}`),
      cmd(`${PAGE} > apres.txt`),
      cmd(`submit ${FLAG}`),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 6, total: 6, captured: true });
      expect(s.paths).toEqual(["proprietaire"]);
      const files = s.vfs["10.10.12.10"];
      expect(files["/home/recrue/avant.txt"]).toContain("État : 2 alertes critiques.");
      expect(files["/home/recrue/apres.txt"]).toContain(`Code de clôture du ticket : ${FLAG}`);
      expect(s.events.filter((e) => e.type === "perm_changed")).toEqual([
        { type: "perm_changed", host: "10.10.12.10", path: SECRETS, mode: 0o644, owner: "appli", group: "lea" },
        { type: "perm_changed", host: "10.10.12.10", path: SECRETS, mode: 0o600, owner: "appli", group: "lea" },
        { type: "perm_changed", host: "10.10.12.10", path: SCRIPT, mode: 0o755, owner: "root", group: "root" },
      ]);
    },
  },
  "groupe : sudo -l, Ctrl+C à l'invite du mot de passe, chemin relatif refusé puis chemin complet": {
    actions: [
      cmd("sudo -l"),
      { type: "interrupt" },
      cmd("cd /srv/appli/config"),
      cmd("sudo chown root:appli secrets.env"),
      cmd("recrue"),
      cmd(`sudo chown root:appli ${SECRETS}`),
      cmd(`sudo chmod 640 ${SECRETS}`),
      cmd(`sudo chmod go-w ${SCRIPT}`),
      cmd("curl localhost:8080"),
      cmd(`submit ${FLAG}`),
    ],
    check: (s) => {
      expect(s.paths).toEqual(["groupe"]);
      expect(s.objectives.filter((o) => !o.done).map((o) => o.id)).toEqual(["verifier"]);
      expect(s.prompt).toBe("recrue@srv-partage:/srv/appli/config$ ");
      expect(s.events).toContainEqual({ type: "http_request", host: "10.10.12.10", port: 8080, method: "GET", path: "/", status: 200 });
    },
  },
};

describe("droits et comptes : rejeu indépendant de l'horloge", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replayUnderClocks(def, actions);
      expect(b).toEqual(a);
      check(a);
    });
  }

  it("restore redonne la même partie que le jeu en direct (invite du mot de passe comprise)", () => {
    const live = new MissionRun(def, { clock: REPLAY_CLOCKS[1] });
    for (const a of SCENARIOS["propriétaire : mot de passe faux puis juste, pages enregistrées avant et après"].actions) {
      if (a.type === "cmd") live.execute(a.line);
      else if (a.type === "hint") live.requestHint();
    }
    const restored = MissionRun.restore(def, live.actions(), { clock: REPLAY_CLOCKS[1] });
    expect(restored.events.all()).toEqual(live.events.all());
    expect(restored.progress()).toEqual({ done: 6, total: 6, captured: true });
  });
});
