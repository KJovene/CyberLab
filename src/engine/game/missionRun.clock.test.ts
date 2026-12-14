import { describe, expect, it } from "vitest";
import { makeTestWorld } from "../testing/fixtures";
import { FIX_SECRET, FIX_TARGET, makeFixMission, SITE_CONF, SITE_CONF_ORIGINAL } from "../testing/fixMission";
import type { NetCall } from "../net/types";
import { MissionRun } from "./missionRun";
import type { MissionDefinition } from "./missionTypes";
import type { RunAction, SavedAction } from "./runActions";

/**
 * Horloge simulée commune au navigateur et au serveur : elle part de la date de début de la partie et
 * avance d'une seconde à chaque action journalisée, avant son exécution. Une partie rejouée avec le même
 * `startedAt` affiche donc les mêmes dates (`ls -l`, en-tête HTTP `Date`) et crée les mêmes fichiers.
 */
const def: MissionDefinition = {
  id: "horloge",
  order: 1,
  title: "Horloge",
  thematique: "decouverte",
  niveau: 1,
  format: "scenario",
  etiquettes: ["reconnaissance"],
  xp: 10,
  summary: "s",
  briefing: "b",
  scope: ["10.10.0.10"],
  objectives: [{ id: "flag", label: "flag", isDone: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct), hints: ["h1", "h2", "h3"] }],
  flag: "CYBERLAB{test}",
  paths: [],
  debrief: "d",
  createWorld: (clock) => makeTestWorld(clock),
};

const START = new Date("2026-12-08T13:32:00Z");
const cmd = (line: string): RunAction => ({ type: "cmd", line });
const httpDate = (out: string) => /Date: ([^\r\n]+)/.exec(out)?.[1];
const HEAD = "curl -sI http://10.10.0.10/";
/** Fichier nommé d'après l'heure (l'équivalent de `touch f-$(date +%s)` avec les commandes actuelles). */
const STAMPED = `D=$(${HEAD} | grep Date); D=\${D%?}; echo x > "f-\${D#Date: }"`;
const files = (run: MissionRun) => run.session.world.attacker.vfs.list("/home/recrue");

describe("horloge simulée", () => {
  it("part de startedAt, avance d'une seconde à chaque action journalisée, avant son exécution", () => {
    const run = MissionRun.create(def, { startedAt: START });
    expect(run.startedAt).toEqual(START);
    expect(run.session.world.clock()).toEqual(START);
    expect(httpDate(run.execute(HEAD).stdout)).toBe("Tue, 08 Dec 2026 13:32:01 GMT");
    run.requestHint();
    expect(run.session.world.clock().toISOString()).toBe("2026-12-08T13:32:02.000Z");
    expect(httpDate(run.execute(HEAD).stdout)).toBe("Tue, 08 Dec 2026 13:32:03 GMT");
  });

  it("une entrée non journalisée (ligne vide, Ctrl+C sans programme, indice sans objectif) ne compte pas", () => {
    const run = MissionRun.create(def, { startedAt: START });
    run.execute("");
    run.interrupt();
    run.execute("submit CYBERLAB{test}");
    expect(run.requestHint()).toBeNull();
    run.execute("");
    expect(run.actions()).toEqual([cmd("submit CYBERLAB{test}")]);
    expect(httpDate(run.execute(HEAD).stdout)).toBe("Tue, 08 Dec 2026 13:32:02 GMT");
  });

  it("deux rejeux avec le même startedAt : mêmes sorties ls -l et curl -I, même fichier nommé d'après l'heure", () => {
    const lines = ["ls -l", HEAD, "sleep-n-existe-pas", STAMPED, "ls", "ls -l"];
    const live = MissionRun.create(def, { startedAt: START });
    for (const l of lines) live.execute(l);
    const a = MissionRun.restore(def, live.actions(), { startedAt: START });
    const b = MissionRun.restore(def, live.actions(), { startedAt: new Date(START) });
    expect(a.transcript()).toEqual(live.transcript());
    expect(b.transcript()).toEqual(live.transcript());
    expect(files(a)).toEqual(files(live));
    expect(files(live)).toContain("f-Tue, 08 Dec 2026 13:32:04 GMT");
    // Un autre startedAt change les dates (et le nom du fichier), jamais le reste.
    const other = MissionRun.restore(def, live.actions(), { startedAt: new Date("2031-07-15T13:47:12Z") });
    expect(files(other)).toContain("f-Tue, 15 Jul 2031 13:47:16 GMT");
    expect(other.transcript()).not.toEqual(live.transcript());
  });

  it("partie reprise puis poursuivie (navigateur) = rejeu du journal complet (serveur), actions inconnues comprises", () => {
    const saved: SavedAction[] = [cmd("ls -l"), { type: "futur", x: 1 }, cmd(HEAD)];
    const client = MissionRun.restore(def, saved, { startedAt: START });
    client.execute(STAMPED);
    client.execute("ls -l");
    const server = MissionRun.restore(def, client.actions(), { startedAt: START });
    expect(server.transcript()).toEqual(client.transcript());
    expect(files(server)).toEqual(files(client));
    expect(files(client)).toContain("f-Tue, 08 Dec 2026 13:32:04 GMT");
  });

  it("un script compte pour une action ; une commande refusée pendant le script ne compte pas", () => {
    const getRoot: NetCall = { kind: "http", host: "10.10.0.10", port: 80, method: "GET", path: "/", headers: { Host: "10.10.0.10" }, body: "" };
    const live = MissionRun.create(def, { startedAt: START });
    live.execute("ls");
    live.beginScript("python", "web.py");
    const res = live.netCall(getRoot);
    expect(res.ok && res.headers?.Date).toBe("Tue, 08 Dec 2026 13:32:02 GMT");
    live.execute("ls");
    live.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(httpDate(live.execute(HEAD).stdout)).toBe("Tue, 08 Dec 2026 13:32:03 GMT");
    const server = MissionRun.restore(def, live.actions(), { startedAt: START });
    expect(server.transcript()).toEqual(live.transcript());
    expect(server.session.world.clock()).toEqual(live.session.world.clock());
  });

  it("modification de correction annulée (retirée du journal) : même heure qu'au rejeu", () => {
    const fixDef = makeFixMission();
    const live = MissionRun.create(fixDef, { startedAt: START });
    live.execute(`curl http://${FIX_TARGET}/secret.txt`);
    live.execute(`submit ${FIX_SECRET}`);
    expect(live.editFix(FIX_TARGET, SITE_CONF, "deny /secret.txt\n")).toEqual({ ok: true });
    expect(live.editFix(FIX_TARGET, SITE_CONF, SITE_CONF_ORIGINAL)).toEqual({ ok: true });
    expect(live.actions()).toHaveLength(2);
    const out = live.execute(`curl -sI http://${FIX_TARGET}/`).stdout;
    expect(httpDate(out)).toBe("Tue, 08 Dec 2026 13:32:03 GMT");
    const server = MissionRun.restore(fixDef, live.actions(), { startedAt: START });
    expect(server.transcript()).toEqual(live.transcript());
  });

  it("modification de correction retirée du MILIEU du journal (commande entre les deux) : même heure qu'au rejeu", () => {
    const fixDef = makeFixMission();
    const live = MissionRun.create(fixDef, { startedAt: START });
    live.execute(`curl http://${FIX_TARGET}/secret.txt`);
    live.execute(`submit ${FIX_SECRET}`);
    live.editFix(FIX_TARGET, SITE_CONF, "deny /secret.txt\n");
    const first = live.execute(`curl -sI http://${FIX_TARGET}/ > h.txt; cat h.txt`).stdout;
    // Les fix-edit n'avancent pas l'horloge : la commande est la 3e action qui compte.
    expect(httpDate(first)).toBe("Tue, 08 Dec 2026 13:32:03 GMT");
    // Retour au contenu d'origine : la modification disparaît du journal, avant la commande.
    live.editFix(FIX_TARGET, SITE_CONF, SITE_CONF_ORIGINAL);
    expect(live.actions().map((a) => a.type)).toEqual(["cmd", "cmd", "cmd"]);
    live.execute("cat h.txt");
    live.editFix(FIX_TARGET, SITE_CONF, "deny /secret.txt\n");
    expect(httpDate(live.execute(`curl -sI http://${FIX_TARGET}/`).stdout)).toBe("Tue, 08 Dec 2026 13:32:05 GMT");
    const server = MissionRun.restore(fixDef, live.actions(), { startedAt: START });
    expect(server.transcript()).toEqual(live.transcript());
    expect(server.session.world.hosts[0].vfs.read("/home/recrue/h.txt")).toBe(live.session.world.hosts[0].vfs.read("/home/recrue/h.txt"));
  });

  it("startedAt exposé en copie : le modifier ne change pas la partie", () => {
    const run = MissionRun.create(def, { startedAt: START });
    run.startedAt.setUTCFullYear(1999);
    expect(run.startedAt).toEqual(START);
    expect(run.session.world.clock()).toEqual(START);
  });

  it("clock imposée (tests) : remplace l'horloge simulée", () => {
    const fixed = () => new Date("2026-01-01T00:00:00Z");
    const run = new MissionRun(def, { clock: fixed, startedAt: START });
    run.execute("ls");
    expect(httpDate(run.execute(HEAD).stdout)).toBe("Thu, 01 Jan 2026 00:00:00 GMT");
  });
});
