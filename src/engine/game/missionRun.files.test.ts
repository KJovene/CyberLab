import { describe, expect, it, vi } from "vitest";
import { INTERNAL_LINE_MESSAGE, ShellSession } from "../shell/session";
import { makeTestWorld } from "../testing/fixtures";
import { MissionRun } from "./missionRun";
import type { MissionDefinition } from "./missionTypes";
import { fileWriteBytes, MAX_FIX_CONTENT_BYTES, MAX_RUN_FILE_BYTES, type RunAction, type SavedAction } from "./runActions";

/**
 * Action `file-write` : un fichier .sh de l'onglet Code écrit dans `~/scripts/` de la machine du joueur,
 * rejoué tel quel (le monde ne dépend jamais de la bibliothèque).
 */
const def: MissionDefinition = {
  id: "scripts",
  order: 1,
  title: "Scripts",
  thematique: "decouverte",
  niveau: 1,
  format: "scenario",
  etiquettes: ["reconnaissance"],
  xp: 10,
  summary: "s",
  briefing: "b",
  scope: ["10.10.0.10"],
  objectives: [{ id: "script", label: "script", isDone: (ev) => ev.some((e) => e.type === "script_run"), hints: ["h1", "h2", "h3"] }],
  flag: "CYBERLAB{test}",
  paths: [],
  debrief: "d",
  createWorld: (clock) => makeTestWorld(clock),
};

const START = new Date("2026-12-08T13:32:00Z");
const write = (path: string, content: string): RunAction => ({ type: "file-write", path, content });
const cmd = (line: string): RunAction => ({ type: "cmd", line });
const VERIF = "#!/bin/bash\nfor h in 10.10.0.10; do ping -c1 $h > /dev/null && echo \"$h ok\"; done\n";

/** État observable du monde de recrue : `ls -l` de ~/scripts et contenu des fichiers. */
const snapshot = (run: MissionRun) => ({
  ls: run.session.execute("ls -laR ~/scripts").stdout,
  verif: run.scriptFile("verif.sh"),
  events: run.events.all(),
});

describe("file-write : écriture d'un script dans ~/scripts", () => {
  it("crée ~/scripts/<chemin> (dossiers compris) en recrue:recrue 0644, journalise l'action", () => {
    const run = MissionRun.create(def, { startedAt: START });
    expect(run.writeFile("outils/verif.sh", VERIF)).toEqual({ ok: true, changed: true });
    expect(run.actions()).toEqual([write("outils/verif.sh", VERIF)]);
    expect(run.scriptFile("outils/verif.sh")).toBe(VERIF);
    expect(run.execute("ls -l ~/scripts/outils").stdout).toBe(`total 4\n-rw-r--r-- 1 recrue recrue ${VERIF.length} Dec  8 13:32 verif.sh\n`);
    expect(run.execute("./scripts/outils/verif.sh").stderr).toBe("bash: ./scripts/outils/verif.sh: Permission denied");
    run.execute("chmod +x scripts/outils/verif.sh");
    expect(run.execute("./scripts/outils/verif.sh").stdout).toBe("10.10.0.10 ok\n");
    const created = run.events.all().filter((e) => e.type === "file_created").map((e) => (e as { path: string }).path);
    expect(created).toEqual(["/home/recrue/scripts", "/home/recrue/scripts/outils", "/home/recrue/scripts/outils/verif.sh"]);
    expect(run.objectives()[0].done).toBe(true);
  });

  it("le même contenu deux fois de suite ne crée pas de nouvelle action", () => {
    const run = MissionRun.create(def, { startedAt: START });
    run.writeFile("verif.sh", VERIF);
    expect(run.writeFile("verif.sh", VERIF)).toEqual({ ok: true, changed: false });
    run.execute("true");
    expect(run.writeFile("verif.sh", VERIF)).toEqual({ ok: true, changed: false });
    expect(run.actions()).toEqual([write("verif.sh", VERIF), cmd("true")]);
  });

  it("enregistrements successifs du même fichier sans autre action : une seule action, même monde qu'au rejeu", () => {
    const run = MissionRun.create(def, { startedAt: START });
    run.execute("echo avant");
    run.writeFile("verif.sh", "echo 1\n");
    run.writeFile("verif.sh", "echo 2\n");
    run.writeFile("verif.sh", "echo 3\n");
    expect(run.actions()).toEqual([cmd("echo avant"), write("verif.sh", "echo 3\n")]);
    run.execute("bash scripts/verif.sh");
    // Une commande entre deux : nouvelle action (la commande a pu lire l'ancienne version).
    run.writeFile("verif.sh", "echo 4\n");
    expect(run.actions()).toHaveLength(4);
    const replay = MissionRun.restore(def, run.actions(), { startedAt: START });
    expect(replay.actions()).toEqual(run.actions());
    expect(snapshot(replay)).toEqual(snapshot(run));
  });

  it("écriture fusionnée qui ramène le fichier à son contenu : le rejeu l'applique quand même, à la même heure", () => {
    const run = MissionRun.create(def, { startedAt: START });
    run.writeFile("verif.sh", VERIF);
    run.execute("true");
    run.writeFile("verif.sh", VERIF + "#");
    run.writeFile("verif.sh", VERIF);
    run.execute("true");
    expect(run.actions()).toEqual([write("verif.sh", VERIF), cmd("true"), write("verif.sh", VERIF), cmd("true")]);
    const replay = MissionRun.restore(def, run.actions(), { startedAt: START, keepTranscript: false });
    expect(replay.actions()).toEqual(run.actions());
    expect(snapshot(replay)).toEqual(snapshot(run));
    for (const r of [run, replay]) {
      expect(r.execute("stat scripts/verif.sh | grep Modify").stdout).toContain("13:32:03");
      expect(r.session.world.clock().toISOString()).toBe("2026-12-08T13:32:05.000Z");
    }
  });

  it("une action d'horloge : la date de modification est celle de l'action, au navigateur comme au rejeu", () => {
    const run = MissionRun.create(def, { startedAt: START });
    run.execute("true");
    run.writeFile("a.sh", "x\n");
    run.writeFile("a.sh", "y\n");
    run.execute("true");
    expect(run.execute("stat scripts/a.sh | grep Modify").stdout).toContain("13:32:02");
    const replay = MissionRun.restore(def, run.actions(), { startedAt: START });
    expect(replay.execute("stat scripts/a.sh | grep Modify").stdout).toContain("13:32:02");
  });

  it("refus sans action ni effet : chemin invalide, trop gros, script en cours, droits", () => {
    const run = MissionRun.create(def, { startedAt: START });
    for (const bad of ["../x.sh", "/etc/x.sh", "a/../b.sh", "x.py", "x.sh.txt", ".sh", "a//b.sh", "./a.sh", ""]) {
      expect(run.writeFile(bad, "echo\n"), bad).toMatchObject({ ok: false });
    }
    expect(run.writeFile("gros.sh", "é".repeat(MAX_FIX_CONTENT_BYTES / 2 + 1))).toMatchObject({ ok: false });
    run.beginScript("python", "a.py");
    expect(run.writeFile("a.sh", "x")).toMatchObject({ ok: false });
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    run.execute("mkdir scripts; chmod 555 scripts");
    expect(run.writeFile("a.sh", "x")).toEqual({ ok: false, message: "(CyberLab) impossible de copier scripts/a.sh dans ta machine : Permission denied" });
    expect(run.actions().filter((a) => a.type === "file-write")).toEqual([]);
  });

  it("journal des fichiers plein (octets UTF-8 du JSON, virgule comprise) : écriture refusée", () => {
    const run = MissionRun.create(def, { startedAt: START });
    const big = "é".repeat(MAX_FIX_CONTENT_BYTES / 2 - 10);
    let refused = 0;
    for (let i = 0; i < 12; i++) {
      const r = run.writeFile(`f${i}.sh`, big);
      if (!r.ok) refused++;
      run.execute("true");
    }
    const bytes = run.actions().filter((a) => a.type === "file-write").reduce((n, a) => n + fileWriteBytes(a as RunAction), 0);
    expect(refused).toBeGreaterThan(0);
    expect(run.actions().filter((a) => a.type === "file-write").length).toBe(9);
    expect(bytes).toBeLessThanOrEqual(MAX_RUN_FILE_BYTES);
  });

  it("rejeu : file-write invalide (hors ~/scripts, .., extension, trop gros) écarté sans effet", () => {
    const saved: SavedAction[] = [
      write("../evil.sh", "x"),
      write("/home/recrue/x.sh", "x"),
      write("ok.py", "x"),
      write("big.sh", "x".repeat(MAX_FIX_CONTENT_BYTES + 1)),
      write("ok.sh", "echo ok\n"),
      { type: "file-write", path: 3, content: "x" },
    ];
    const run = MissionRun.restore(def, saved, { startedAt: START });
    expect(run.actions()).toEqual([write("ok.sh", "echo ok\n"), { type: "file-write", path: 3, content: "x" }]);
    expect(run.execute("ls ~/scripts; ls /home").stdout).toBe("ok.sh\nrecrue\n");
  });

  it("erreur interne inattendue après un changement du monde : la ligne reste journalisée, le rejeu est identique", () => {
    const original = ShellSession.prototype.runScript;
    // Erreur déterministe (comme un débordement de pile) après une écriture.
    const spy = vi.spyOn(ShellSession.prototype, "runScript").mockImplementation(function (this: ShellSession, script, io) {
      const out = original.call(this, script, io);
      if (this.history.at(-1)?.startsWith("touch /tmp/marqueur")) throw new RangeError("Maximum call stack size exceeded");
      return out;
    });
    try {
      const run = MissionRun.create(def, { startedAt: START });
      expect(run.execute("touch /tmp/marqueur; echo x")).toMatchObject({ stderr: INTERNAL_LINE_MESSAGE, exitCode: 1 });
      expect(run.actions()).toEqual([cmd("touch /tmp/marqueur; echo x")]);
      const replay = MissionRun.restore(def, run.actions(), { startedAt: START });
      expect(replay.execute("ls /tmp").stdout).toBe(run.execute("ls /tmp").stdout);
      expect(replay.events.all()).toEqual(run.events.all());
    } finally {
      spy.mockRestore();
    }
  });
});
