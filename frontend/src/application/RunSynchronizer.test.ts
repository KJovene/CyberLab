import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedAction } from "@/domain/generated";
import { ServiceUnavailableError, SignedOutError } from "./errors";
import type { SaveResult } from "./ports/RunGateway";
import { RunSynchronizer, type SyncState } from "./RunSynchronizer";
import { FakeTimer, settle } from "./testing/FakeTimer";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const STARTED_AT = "2026-12-08T13:32:00.000Z";
const run = (...lines: string[]) => ({ startedAt: STARTED_AT, actions: lines.map((line): SavedAction => ({ type: "cmd", line })) });

let gateway: ScriptedRunGateway;
let timer: FakeTimer;
let sync: RunSynchronizer;
let states: SyncState[];
const onStartedAt = vi.fn();

beforeEach(() => {
  onStartedAt.mockReset();
  gateway = new ScriptedRunGateway();
  timer = new FakeTimer();
  sync = new RunSynchronizer(gateway, timer);
  states = [];
  sync.subscribe(() => states.push(sync.state));
  sync.start("initiation", run("a"), onStartedAt);
});

const sentLines = () => gateway.saves.map((save) => save.lines);

describe("sauvegarde automatique", () => {
  it("n'envoie rien tant que la partie est celle du serveur", async () => {
    sync.schedule(run("a"));
    sync.flush();
    sync.retry();
    await settle();
    expect(gateway.saves).toEqual([]);
    expect(states).toEqual([]);
  });

  it("envoie toute la partie, avec son début", async () => {
    sync.schedule(run("a", "b"));
    await settle();
    expect(gateway.saves).toEqual([{ missionId: "initiation", startedAt: STARTED_AT, lines: ["a", "b"], leaving: false }]);
    expect(states).toEqual([{ status: "saving" }, { status: "saved" }]);
    expect(onStartedAt).not.toHaveBeenCalled();
  });

  it("une seule requête à la fois ; la partie la plus récente part ensuite", async () => {
    const release = gateway.hold();
    for (const lines of [["b"], ["b", "c"], ["b", "c", "d"]]) sync.schedule(run(...lines));
    await settle();
    expect(sentLines()).toEqual([["b"]]);
    release();
    await settle();
    expect(sentLines()).toEqual([["b"], ["b", "c", "d"]]);
    expect(states).toEqual([{ status: "saving" }, { status: "saved" }]);
  });

  it("signale le début retenu par le serveur s'il diffère", async () => {
    const other = "2026-12-01T08:00:00.000Z";
    gateway.answer({ kind: "saved", startedAt: other });
    onStartedAt.mockImplementation((startedAt: string) => sync.schedule({ ...run("a", "b"), startedAt }));
    sync.schedule(run("a", "b"));
    await settle();
    expect(onStartedAt).toHaveBeenCalledExactlyOnceWith(other);
    expect(gateway.saves).toHaveLength(1);
    sync.schedule({ ...run("a", "b", "c"), startedAt: other });
    await settle();
    expect(gateway.saves.at(-1)?.startedAt).toBe(other);
  });
});

describe("panne passagère", () => {
  it("réseau coupé : « non enregistré » reste affiché et la sauvegarde repart seule, de plus en plus tard", async () => {
    gateway.answer({ kind: "unreachable" }, { kind: "unreachable" }, { kind: "unreachable" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: "unreachable" });
    await timer.advance(1_999);
    expect(gateway.saves).toHaveLength(1);
    await timer.advance(1);
    expect(gateway.saves).toHaveLength(2);
    await timer.advance(2_000);
    expect(gateway.saves).toHaveLength(2);
    await timer.advance(2_000);
    expect(gateway.saves).toHaveLength(3);
    expect(states).toEqual([{ status: "saving" }, { status: "error", reason: "unreachable" }]);
    await timer.advance(8_000);
    expect(sync.state).toEqual({ status: "saved" });
    expect(timer.pending).toBe(0);
  });

  it("l'attente entre deux essais ne dépasse pas 30 secondes, et repart de zéro après un succès", async () => {
    gateway.answer(...Array.from({ length: 8 }, (): SaveResult => ({ kind: "unreachable" })));
    sync.schedule(run("a", "b"));
    await settle();
    for (let i = 0; i < 8; i++) await timer.advance(30_000);
    expect(gateway.saves).toHaveLength(9);
    expect(sync.state).toEqual({ status: "saved" });
    gateway.answer({ kind: "unreachable" });
    sync.schedule(run("a", "b", "c"));
    await settle();
    await timer.advance(2_000);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("503 : attend le délai demandé par le serveur", async () => {
    gateway.answer({ kind: "busy", retryAfterMs: 5_000 });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: "busy" });
    await timer.advance(4_999);
    expect(gateway.saves).toHaveLength(1);
    await timer.advance(1);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("une commande, ou le retour du réseau, relance tout de suite sans doubler l'essai prévu", async () => {
    gateway.answer({ kind: "unreachable" }, { kind: "unreachable" });
    sync.schedule(run("a", "b"));
    await settle();
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(sentLines()).toEqual([["a", "b"], ["a", "b", "c"]]);
    sync.retry();
    await settle();
    expect(gateway.saves).toHaveLength(3);
    expect(timer.pending).toBe(0);
  });

  it("commande tapée pendant un envoi qui échoue : elle part avec l'essai suivant", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    release({ kind: "busy", retryAfterMs: 2_000 });
    await settle();
    expect(gateway.saves).toHaveLength(1);
    await timer.advance(2_000);
    expect(sentLines().at(-1)).toEqual(["a", "b", "c"]);
  });

  it("429 (autre sauvegarde en cours) : nouvel essai discret, puis erreur si cela dure", async () => {
    gateway.answer({ kind: "concurrent" }, { kind: "concurrent" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "saving" });
    await timer.advance(400);
    expect(gateway.saves).toHaveLength(2);
    expect(sync.state).toEqual({ status: "error", reason: "unreachable" });
    await timer.advance(4_000);
    expect(sync.state).toEqual({ status: "saved" });
  });
});

describe("refus du serveur", () => {
  it("401 : rien n'est perdu, la commande suivante renvoie tout", async () => {
    gateway.answer({ kind: "signedOut" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "expired" });
    expect(timer.pending).toBe(0);
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(sentLines().at(-1)).toEqual(["a", "b", "c"]);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it.each(["invalid", "tooLong", "tooHeavy"] as const)("%s : pas de nouvel essai avant la commande suivante", async (kind) => {
    gateway.answer({ kind });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: kind });
    expect(timer.pending).toBe(0);
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("422 pendant qu'une commande est tapée : la partie la plus récente est essayée", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    release({ kind: "tooHeavy" });
    await settle();
    expect(sentLines().at(-1)).toEqual(["a", "b", "c"]);
  });

  it("409 : partie recommencée ailleurs, plus rien n'est envoyé", async () => {
    gateway.answer({ kind: "restarted" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: "restarted" });
    sync.schedule(run("a", "b", "c"));
    sync.retry();
    sync.flush();
    await settle();
    expect(gateway.saves).toHaveLength(1);
  });
});

describe("page masquée ou quittée", () => {
  it("ce qui n'est pas enregistré part dans une requête qui survit à la page", async () => {
    gateway.answer({ kind: "unreachable" });
    sync.schedule(run("a", "b"));
    await settle();
    sync.flush();
    expect(gateway.saves.at(-1)).toMatchObject({ lines: ["a", "b"], leaving: true });
    sync.flush();
    await settle();
    expect(gateway.saves).toHaveLength(2);
    expect(timer.pending).toBe(0);
  });

  it("409 sur ce dernier envoi : plus aucun envoi ensuite", async () => {
    gateway.answer({ kind: "unreachable" }, { kind: "restarted" });
    sync.schedule(run("a", "b"));
    await settle();
    sync.flush();
    await settle();
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(gateway.saves).toHaveLength(2);
  });

  it("stop : dernier envoi, puis ni nouvel essai ni changement d'état", async () => {
    gateway.answer({ kind: "unreachable" }, { kind: "unreachable" });
    sync.schedule(run("a", "b"));
    await settle();
    sync.stop();
    expect(gateway.saves.at(-1)?.leaving).toBe(true);
    const seen = states.length;
    await settle();
    expect(timer.pending).toBe(0);
    expect(states).toHaveLength(seen);
  });

  it("stop pendant un envoi : la partie la plus récente part encore, et la partie ouverte ensuite n'en voit rien", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    sync.stop();
    sync.start("autre", run(), onStartedAt);
    release({ kind: "saved", startedAt: "2026-01-01T00:00:00.000Z" });
    await settle();
    expect(gateway.saves.map((save) => [save.missionId, save.lines])).toEqual([
      ["initiation", ["a", "b"]],
      ["initiation", ["a", "b", "c"]],
    ]);
    expect(sync.state).toEqual({ status: "idle" });
    expect(onStartedAt).not.toHaveBeenCalled();
  });
});

describe("recommencer", () => {
  it("attend l'envoi en cours, efface la partie, puis n'envoie plus l'ancienne", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    const reset = sync.reset("initiation");
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(gateway.resets).toEqual([]);
    release();
    expect(await reset).toBe(true);
    expect(gateway.resets).toEqual(["initiation"]);
    sync.schedule(run("a", "b", "c", "d"));
    await settle();
    expect(gateway.saves).toHaveLength(1);
  });

  it("échec : ce qui a changé entre-temps est enregistré, et l'échec reste affiché", async () => {
    gateway.resetError = new ServiceUnavailableError();
    const reset = sync.reset("initiation");
    sync.schedule(run("a", "b"));
    expect(await reset).toBe(false);
    expect(sentLines()).toEqual([["a", "b"]]);
    expect(sync.state).toEqual({ status: "error", reason: "resetFailed" });
  });

  it("session expirée : lien de connexion", async () => {
    gateway.resetError = new SignedOutError();
    expect(await sync.reset("initiation")).toBe(false);
    expect(sync.state).toEqual({ status: "expired" });
  });

  it("échec après un 409 : la sauvegarde reste arrêtée", async () => {
    gateway.answer({ kind: "restarted" });
    sync.schedule(run("a", "b"));
    await settle();
    gateway.resetError = new ServiceUnavailableError();
    expect(await sync.reset("initiation")).toBe(false);
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(gateway.saves).toHaveLength(1);
  });
});
