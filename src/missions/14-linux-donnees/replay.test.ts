import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import type { RunAction } from "../../engine/game/runActions";
import { getMission } from "../index";
import { cmd, hint, REPLAY_STARTS, replayUnderStarts, type ReplaySnapshot } from "../shared/replayKit";

/**
 * Empreintes, téléchargements et transformations ne dépendent pas de la date : rejouée à partir de deux dates
 * très différentes, une partie donne les mêmes fichiers, les mêmes événements et les mêmes chemins.
 */
const def = getMission("linux-donnees")!;
const DL = "/home/recrue/telechargements";
const NAS = "/mnt/nas/projets/tilleuls/structura-indice-b";
const URL = "http://depot.structura.test/livraisons/tilleuls-indice-c/";

const SCENARIOS: Record<string, { actions: RunAction[]; check: (s: ReplaySnapshot) => void }> = {
  "dépôt : compte rendu par tee, téléchargement, liste par awk, sed, tr et sort": {
    actions: [
      cmd("cat ticket.txt"),
      cmd("cd telechargements"),
      cmd("sha256sum -c SHA256SUMS | tee ~/verification.txt"),
      hint,
      cmd(`curl ${URL}coupe-aa.pdf > coupe-aa.pdf`),
      cmd("sha256sum -c SHA256SUMS > ~/verification-2.txt"),
      cmd(`awk -F';' '$6 == "oui" {print $4}' ~/export/clients.csv | sed 's/^mailto://' | tr 'A-Z' 'a-z' | sort -u > ~/liste-diffusion.txt`),
      cmd("submit coupe-aa.pdf"),
    ],
    check: (s) => {
      expect(s.progress).toEqual({ done: 5, total: 5, captured: true });
      expect(s.paths).toEqual(["depot"]);
      const files = s.vfs["10.10.14.10"];
      expect(files["/home/recrue/verification.txt"]).toContain("coupe-aa.pdf: FAILED");
      expect(files["/home/recrue/verification-2.txt"]).not.toContain("FAILED");
      expect(s.events).toContainEqual({ type: "http_request", host: "203.0.113.40", port: 80, method: "GET", path: "/livraisons/tilleuls-indice-c/coupe-aa.pdf", status: 200 });
    },
  },
  "sauvegarde : empreinte de la copie vérifiée, cp, liste par grep, cut et uniq": {
    actions: [
      cmd(`cd ${DL} && sha256sum -c SHA256SUMS > ~/verification.txt`),
      cmd(`sha256sum ${NAS}/coupe-aa.pdf`),
      cmd(`cp ${NAS}/coupe-aa.pdf ${DL}/`),
      cmd(`grep ';oui$' ~/export/clients.csv | cut -d';' -f4 | sed 's/mailto://' | tr '[:upper:]' '[:lower:]' | sort | uniq > ~/liste-diffusion.txt`),
      cmd("submit coupe-aa.pdf"),
    ],
    check: (s) => {
      expect(s.paths).toEqual(["sauvegarde"]);
      expect(s.objectives.filter((o) => !o.done).map((o) => o.id)).toEqual(["ticket"]);
      expect(s.prompt).toBe("recrue@poste-admin:~/telechargements$ ");
    },
  },
};

describe("transformer des données : rejeu indépendant de la date de départ", () => {
  for (const [name, { actions, check }] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const [a, b] = replayUnderStarts(def, actions);
      expect(b).toEqual(a);
      check(a);
    });
  }

  it("restore redonne la même partie que le jeu en direct", () => {
    const live = new MissionRun(def, { startedAt: REPLAY_STARTS[1] });
    for (const a of SCENARIOS["dépôt : compte rendu par tee, téléchargement, liste par awk, sed, tr et sort"].actions) {
      if (a.type === "cmd") live.execute(a.line);
      else if (a.type === "hint") live.requestHint();
    }
    const restored = MissionRun.restore(def, live.actions(), { startedAt: REPLAY_STARTS[1] });
    expect(restored.events.all()).toEqual(live.events.all());
    expect(restored.progress()).toEqual({ done: 5, total: 5, captured: true });
  });
});
