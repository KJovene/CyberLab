import { beforeEach, describe, expect, it } from "vitest";
import type { SavedAction } from "@/domain/generated";
import { ServiceUnavailableError } from "./errors";
import { MissionPlayer } from "./MissionPlayer";
import { RunSynchronizer } from "./RunSynchronizer";
import { CRASHING_LINE, FakeEngine } from "./testing/FakeEngine";
import { ALICE, FakeSessions } from "./testing/FakeSessions";
import { FakeTimer, settle } from "./testing/FakeTimer";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const NOW = "2026-12-21T10:00:00.000Z";
const SERVER_START = "2026-12-08T13:32:00.000Z";

let engine: FakeEngine;
let gateway: ScriptedRunGateway;
let sync: RunSynchronizer;
let player: MissionPlayer;

beforeEach(() => {
  engine = new FakeEngine();
  gateway = new ScriptedRunGateway();
  sync = new RunSynchronizer("initiation", ALICE.id, gateway, new FakeSessions(), new FakeTimer());
  player = new MissionPlayer(engine, sync, { now: () => new Date(NOW) });
});

const cmd = (line: string): SavedAction => ({ type: "cmd", line });
const saved = (...lines: string[]) => ({ readable: true as const, startedAt: SERVER_START, actions: lines.map(cmd) });

function playing() {
  const snapshot = player.getSnapshot();
  if (snapshot.phase !== "playing") throw new Error(`phase inattendue : ${snapshot.phase}`);
  return snapshot;
}
const shown = () => playing().game.screen.lines.map((line) => (line.kind === "prompt" ? line.prompt + line.text : line.text));

describe("ouverture", () => {
  it("partie neuve : commence maintenant, sans rien enregistrer", async () => {
    const opening = player.open(null);
    expect(player.getSnapshot()).toEqual({ phase: "loading" });
    await opening;
    expect(engine.opened).toEqual([{ startedAt: NOW, replayed: 0 }]);
    expect(playing().game).toMatchObject({ prompt: "$ ", hint: null, history: [] });
    expect(shown()).toEqual([]);
    await settle();
    expect(gateway.saves).toEqual([]);
  });

  it("partie enregistrée : rejouée depuis son début, sans la renvoyer", async () => {
    await player.open(saved("un"));
    expect(engine.opened).toEqual([{ startedAt: SERVER_START, replayed: 1 }]);
    expect(shown()).toEqual(["$ un", `un à ${SERVER_START}`]);
    expect(playing().game.history).toEqual(["un"]);
    expect(playing().game.state.done).toBe(1);
    await settle();
    expect(gateway.saves).toEqual([]);
  });

  it("partie illisible pour le serveur : rien n'est joué ni enregistré sans choix explicite", async () => {
    await player.open({ readable: false, startedAt: SERVER_START });
    expect(player.getSnapshot().phase).toBe("unreadable");
    player.execute("un");
    sync.flush();
    await settle();
    expect(engine.opened).toEqual([]);
    expect(gateway.saves).toEqual([]);

    await player.restart();
    expect(gateway.resets).toEqual(["initiation"]);
    player.execute("un");
    await settle();
    expect(gateway.saves.map((save) => save.lines)).toEqual([["un"]]);
  });

  it("partie que le moteur ne peut pas rejouer : même choix, avec un moteur neuf", async () => {
    engine.failingOpens = 1;
    await player.open(saved("un"));
    expect(player.getSnapshot().phase).toBe("unreadable");
    expect(engine.resets).toBe(1);
    await player.restart();
    expect(playing().game.history).toEqual([]);
  });

  it("« Recommencer » en échec : la partie illisible reste en place", async () => {
    gateway.resetError = new ServiceUnavailableError();
    await player.open({ readable: false, startedAt: SERVER_START });
    await player.restart();
    expect(player.getSnapshot()).toEqual({ phase: "unreadable", sync: { status: "error", reason: "resetFailed" } });
  });

  it("moteur impossible à charger : échec signalé", async () => {
    engine.loadError = new Error("404");
    await player.open(null);
    expect(player.getSnapshot()).toEqual({ phase: "failed", reason: "load" });
  });

  it("ouverte, fermée puis rouverte aussitôt (mode strict de React) : une seule partie reste ouverte", async () => {
    const first = player.open(null);
    player.close();
    const second = player.open(null);
    await Promise.all([first, second]);
    expect(engine.opened).toHaveLength(1);
    player.close();
    expect(engine.freed).toBe(1);
    expect(player.getSnapshot().phase).toBe("loading");
  });
});

describe("jeu", () => {
  beforeEach(() => player.open(null));

  it("exécute une ligne, l'affiche et enregistre la partie", async () => {
    let notified = 0;
    player.subscribe(() => notified++);
    player.execute("un");
    expect(notified).toBeGreaterThan(0);
    expect(shown()).toEqual(["$ un", `un à ${NOW}`]);
    expect(playing().game.state.objectives[0]?.done).toBe(true);
    await settle();
    expect(gateway.saves).toMatchObject([{ startedAt: NOW, lines: ["un"] }]);
    expect(playing().sync).toEqual({ status: "saved" });
  });

  it("garde le même instantané tant que rien ne change (useSyncExternalStore)", () => {
    expect(player.getSnapshot()).toBe(player.getSnapshot());
  });

  it("ligne vide, Ctrl+C et Ctrl+L ne changent que l'écran", async () => {
    player.execute("  ");
    player.abandon("un brouillon");
    expect(shown()).toEqual(["$   ", "$ un brouillon^C"]);
    player.clearScreen();
    expect(shown()).toEqual([]);
    await settle();
    expect(gateway.saves).toEqual([]);
  });

  it("l'indice reste affiché tant que son objectif est l'objectif courant", async () => {
    player.requestHint();
    expect(playing().game.hint).toMatchObject({ level: 1, text: "Cherche un fichier." });
    player.execute("autre chose");
    expect(playing().game.hint).not.toBeNull();
    player.execute("un");
    expect(playing().game.hint).toBeNull();
    await settle();
    expect(gateway.saves.at(-1)?.lines).toEqual(["hint", "autre chose", "un"]);
  });

  it("recommencer : l'ancienne partie est libérée, la nouvelle est distincte", async () => {
    player.execute("un");
    const { runKey } = playing();
    await player.restart();
    expect(engine.freed).toBe(1);
    expect(playing().runKey).not.toBe(runKey);
    expect(shown()).toEqual([]);
  });

  it("recommencer en échec : la partie continue", async () => {
    gateway.resetError = new ServiceUnavailableError();
    player.execute("un");
    await player.restart();
    expect(shown()).toHaveLength(2);
    expect(playing().sync).toEqual({ status: "error", reason: "resetFailed" });
  });

  it("fermée pendant « Recommencer » : aucune partie n'est rouverte", async () => {
    const restarting = player.restart();
    player.close();
    await restarting;
    expect(engine.opened).toHaveLength(1);
    expect(player.getSnapshot().phase).toBe("loading");
  });

  it("autre début retenu par le serveur : la même partie est rejouée avec lui, sans changer d'écran de jeu", async () => {
    const { runKey } = playing();
    gateway.answer({ kind: "saved", startedAt: SERVER_START });
    player.execute("un");
    await settle();
    expect(shown()).toEqual(["$ un", `un à ${SERVER_START}`]);
    expect(engine.freed).toBe(1);
    expect(playing().runKey).toBe(runKey);
    expect(gateway.saves).toHaveLength(1);
    player.execute("deux");
    await settle();
    expect(gateway.saves.at(-1)).toMatchObject({ startedAt: SERVER_START, lines: ["un", "deux"] });
  });

  it("commande tapée pendant l'envoi qui change le début : gardée et enregistrée avec le nouveau début", async () => {
    const release = gateway.hold();
    player.execute("un");
    player.execute("deux");
    release({ kind: "saved", startedAt: SERVER_START });
    await settle();
    expect(gateway.saves.at(-1)).toMatchObject({ startedAt: SERVER_START, lines: ["un", "deux"] });
    expect(playing().sync).toEqual({ status: "saved" });
  });

  it("fermée avec une sauvegarde en échec : la partie est gardée, puis reprise telle quelle", async () => {
    gateway.answer({ kind: "unreachable" });
    player.execute("un");
    await settle();
    player.close();
    const held = await sync.unsavedRun();
    expect(held?.actions).toEqual([cmd("un")]);

    const next = new MissionPlayer(engine, sync, { now: () => new Date(NOW) });
    await next.open({ readable: true, startedAt: NOW, actions: [cmd("un")] });
    await settle();
    expect(gateway.saves.map((save) => save.lines)).toEqual([["un"], ["un"]]);
    expect(next.getSnapshot()).toMatchObject({ phase: "playing", sync: { status: "saved" }, game: { history: ["un"] } });
  });

  it("fermée : ne suit plus la sauvegarde ; rouverte, chaque état n'est signalé qu'une fois", async () => {
    player.close();
    await player.open(null);
    const seen: unknown[] = [];
    player.subscribe(() => seen.push(player.getSnapshot()));
    const release = gateway.hold();
    player.execute("un");
    // « Sauvegarde en cours », puis la partie elle-même.
    expect(seen).toHaveLength(2);
    release();
    await settle();
    expect(seen).toHaveLength(3);
    player.close();
    seen.length = 0;
    sync.schedule({ startedAt: NOW, actions: [cmd("un"), cmd("deux")] });
    await settle();
    expect(seen).toEqual([]);
  });
});

describe("arrêt du moteur", () => {
  beforeEach(async () => {
    await player.open(null);
    player.execute("un");
    await settle();
  });

  it("moteur neuf, partie restaurée sans la ligne fautive, message affiché ; elle n'est ni rejouée ni enregistrée", async () => {
    player.execute(CRASHING_LINE);
    await settle();
    expect(engine.resets).toBe(1);
    expect(engine.freed).toBe(0);
    expect(engine.opened.at(-1)).toEqual({ startedAt: NOW, replayed: 1 });
    expect(playing().engineStopped).toBe(true);
    expect(shown()).toEqual(["$ un", `un à ${NOW}`, `$ ${CRASHING_LINE}`]);
    expect(gateway.saves.map((save) => save.lines)).toEqual([["un"]]);

    player.execute("deux");
    await settle();
    expect(playing().engineStopped).toBe(false);
    expect(playing().game.state.phase).toBe("captured");
    expect(gateway.saves.at(-1)?.lines).toEqual(["un", "deux"]);
    player.close();
    expect(engine.freed).toBe(1);
  });

  it("la même ligne refaite : un redémarrage par essai, jamais en boucle", async () => {
    for (const count of [1, 2, 3]) {
      player.execute(CRASHING_LINE);
      await settle();
      expect(engine.resets).toBe(count);
      expect(playing().game.history).toEqual(["un"]);
    }
  });

  it("restauration impossible : échec signalé, la partie enregistrée reste intacte", async () => {
    engine.failingOpens = 1;
    player.execute(CRASHING_LINE);
    await settle();
    expect(player.getSnapshot()).toEqual({ phase: "failed", reason: "stopped" });
    player.execute("deux");
    player.close();
    await settle();
    expect(engine.freed).toBe(0);
    expect(gateway.saves).toHaveLength(1);
  });

  it("fermée pendant le redémarrage : aucune partie n'est rouverte", async () => {
    player.execute(CRASHING_LINE);
    player.close();
    await settle();
    expect(engine.opened).toHaveLength(1);
    expect(player.getSnapshot().phase).toBe("loading");
  });

  it("arrêt pendant une demande d'indice : partie restaurée, sans ligne ajoutée à l'écran", async () => {
    engine.stopOnNextCall = true;
    player.requestHint();
    await settle();
    expect(playing().engineStopped).toBe(true);
    expect(shown()).toEqual(["$ un", `un à ${NOW}`]);
  });

  it("arrêt en rejouant la partie avec le début du serveur : moteur neuf, même partie, et ce début est gardé", async () => {
    gateway.answer({ kind: "saved", startedAt: SERVER_START });
    player.execute("autre");
    engine.failingOpens = 1;
    await settle();
    expect(engine.resets).toBe(1);
    expect(engine.freed).toBe(0);
    expect(engine.opened.at(-1)).toEqual({ startedAt: SERVER_START, replayed: 2 });
    expect(playing().game.history).toEqual(["un", "autre"]);
    player.execute("deux");
    await settle();
    expect(gateway.saves.at(-1)).toMatchObject({ startedAt: SERVER_START, lines: ["un", "autre", "deux"] });
  });
});
