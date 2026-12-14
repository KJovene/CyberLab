import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { cmd, hint, REPLAY_STARTS, replayUnderStarts, type ReplaySnapshot } from "../shared/replayKit";
import { REFERENCE_SCRIPT } from "./content";

/**
 * Le script de l'onglet Code est une action de la partie (file-write) : rejouée à partir de deux dates très
 * différentes, une partie donne le même script, les mêmes droits, le même rapport, les mêmes événements.
 */
const def = getMission("linux-script")!;
const write = (path: string, content: string): RunAction => ({ type: "file-write", path, content });

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReplaySnapshot) => void }> = {
  "script : écrit, corrigé, refusé sans x, chmod +x, lancé": {
    actions: [
      cmd("cat ticket.txt"),
      cmd("ping -c 1 poste-marc"),
      write("verif.sh", "#!/bin/bash\nfor machine in $(cat $1); do\n  ping -c 1 $machine\ndone\n"),
      cmd("./scripts/verif.sh machines.txt"),
      hint,
      write("verif.sh", REFERENCE_SCRIPT),
      cmd("chmod +x scripts/verif.sh"),
      cmd("./scripts/verif.sh machines.txt"),
      cmd("cat rapport.txt"),
      cmd("submit borne-wifi-rdc"),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 6, total: 6, captured: true });
      expect(s.paths).toEqual(["script"]);
      const files = s.vfs["192.168.10.5"];
      expect(files["/home/recrue/scripts/verif.sh"]).toBe(REFERENCE_SCRIPT);
      expect(files["/home/recrue/rapport.txt"]).toBe("borne-wifi-rdc\n");
      expect(s.events.filter((e) => e.type === "script_run")).toHaveLength(1);
      expect(s.events.filter((e) => e.type === "script_ended")).toHaveLength(1);
    },
  },
  "boucle à l'invite : capture sans le script": {
    actions: [cmd("for m in $(cat machines.txt); do ping -c 1 $m > /dev/null || echo $m; done > rapport.txt"), cmd("submit borne-wifi-rdc")],
    check: (s) => {
      expect(s.paths).toEqual(["boucle-invite"]);
      expect(s.objectives.filter((o) => !o.done).map((o) => o.id)).toEqual(["script", "executable", "rapport"]);
    },
  },
};

describe("automatiser : rejeu indépendant de la date de départ", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replayUnderStarts(def, actions);
      expect(b).toEqual(a);
      check(a);
    });
  }

  it("restore redonne la même partie que le jeu en direct (enregistrements de l'onglet Code compris)", () => {
    const live = new MissionRun(def, { startedAt: REPLAY_STARTS[1] });
    for (const a of SCENARIOS["script : écrit, corrigé, refusé sans x, chmod +x, lancé"].actions) {
      if (a.type === "cmd") live.execute(a.line);
      else if (a.type === "hint") live.requestHint();
      else if (a.type === "file-write") live.writeFile(a.path, a.content);
    }
    const restored = MissionRun.restore(def, live.actions(), { startedAt: REPLAY_STARTS[1] });
    expect(restored.events.all()).toEqual(live.events.all());
    expect(restored.progress()).toEqual({ done: 6, total: 6, captured: true });
  });

  it("enregistrement annulé (W, commande, W+a, puis retour à W) : rejeu identique, horloge comprise", () => {
    const W = "#!/bin/bash\necho bonjour\n";
    const startedAt = REPLAY_STARTS[1];
    const live = new MissionRun(def, { startedAt });
    live.writeFile("verif.sh", W);
    live.execute("cat ticket.txt");
    // Un caractère tapé (enregistrement automatique), puis annulé : la seconde écriture remplace la
    // première sur place (aucune action entre elles), le fichier revient au contenu qu'il avait déjà.
    expect(live.writeFile("verif.sh", W + "a")).toEqual({ ok: true, changed: true });
    expect(live.writeFile("verif.sh", W)).toEqual({ ok: true, changed: true });
    expect(live.actions()).toEqual([write("verif.sh", W), cmd("cat ticket.txt"), write("verif.sh", W)]);
    const saved = [...live.actions()];
    // Rechargement au navigateur (avec transcript) et rejeu serveur (sans, avec budget).
    const restored = MissionRun.restore(def, saved, { startedAt });
    const replayed = MissionRun.restore(def, saved, { startedAt, keepTranscript: false, shouldStop: () => false });
    const runs = [live, restored, replayed];
    const time = runs.map((r) => r.execute("date +%T").stdout);
    expect(time[0]).toBe("13:47:16\n");
    for (const r of runs.slice(1)) {
      expect(r.actions()).toEqual(live.actions());
      expect(r.events.all()).toEqual(live.events.all());
    }
    expect(time).toEqual([time[0], time[0], time[0]]);
    expect(live.events.all().filter((e) => e.type === "file_modified")).toHaveLength(1);
  });
});
