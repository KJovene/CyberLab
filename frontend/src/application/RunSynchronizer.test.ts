import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedAction } from "@/domain/generated";
import { OtherPlayerError, ServiceUnavailableError, SignedOutError } from "./errors";
import type { SaveResult } from "./ports/RunGateway";
import { RunSynchronizer, type SyncState } from "./RunSynchronizer";
import { FakeTimer, settle } from "./testing/FakeTimer";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const KEY = { playerId: "1", missionId: "initiation" };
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
  sync = new RunSynchronizer(KEY, gateway, timer);
  states = [];
  sync.subscribe(() => states.push(sync.state));
  sync.start(run("a"), onStartedAt);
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

  it("une partie qui n'a pas changé n'est pas renvoyée, même refusée", async () => {
    gateway.answer({ kind: "tooLong" });
    sync.schedule(run("a", "b"));
    await settle();
    sync.schedule(run("a", "b"));
    await settle();
    expect(sentLines()).toEqual([["a", "b"]]);
    expect(sync.state).toEqual({ status: "error", reason: "tooLong" });
  });

  it("envoie toute la partie, avec son début", async () => {
    sync.schedule(run("a", "b"));
    await settle();
    expect(gateway.saves).toEqual([{ ...KEY, startedAt: STARTED_AT, lines: ["a", "b"] }]);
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
    sync.schedule(run("a", "b"));
    await settle();
    expect(onStartedAt).toHaveBeenCalledExactlyOnceWith(other);
    expect(gateway.saves).toHaveLength(1);
    expect(sync.state).toEqual({ status: "saved" });
    sync.schedule({ ...run("a", "b", "c"), startedAt: other });
    await settle();
    expect(gateway.saves.at(-1)?.startedAt).toBe(other);
  });
});

describe("panne passagère", () => {
  it("réseau coupé : « non enregistré » reste affiché et la sauvegarde repart seule, de plus en plus tard", async () => {
    gateway.answer({ kind: "unavailable", retryAfterMs: 0 }, { kind: "unavailable", retryAfterMs: 0 }, { kind: "unavailable", retryAfterMs: 0 });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: "unavailable" });
    await timer.advance(1_999);
    expect(gateway.saves).toHaveLength(1);
    await timer.advance(1);
    expect(gateway.saves).toHaveLength(2);
    await timer.advance(2_000);
    expect(gateway.saves).toHaveLength(2);
    await timer.advance(2_000);
    expect(gateway.saves).toHaveLength(3);
    expect(states).toEqual([{ status: "saving" }, { status: "error", reason: "unavailable" }]);
    await timer.advance(8_000);
    expect(sync.state).toEqual({ status: "saved" });
    expect(timer.pending).toBe(0);
  });

  it("l'attente entre deux essais ne dépasse pas 30 secondes, et repart de zéro après un succès", async () => {
    gateway.answer(...Array.from({ length: 8 }, (): SaveResult => ({ kind: "unavailable", retryAfterMs: 0 })));
    sync.schedule(run("a", "b"));
    await settle();
    for (let i = 0; i < 8; i++) await timer.advance(30_000);
    expect(gateway.saves).toHaveLength(9);
    expect(sync.state).toEqual({ status: "saved" });
    gateway.answer({ kind: "unavailable", retryAfterMs: 0 });
    sync.schedule(run("a", "b", "c"));
    await settle();
    await timer.advance(2_000);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("503 : attend le délai demandé par le serveur", async () => {
    gateway.answer({ kind: "unavailable", retryAfterMs: 5_000 });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: "unavailable" });
    await timer.advance(4_999);
    expect(gateway.saves).toHaveLength(1);
    await timer.advance(1);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("une commande, ou le retour du réseau, relance tout de suite sans doubler l'essai prévu", async () => {
    gateway.answer({ kind: "unavailable", retryAfterMs: 0 }, { kind: "unavailable", retryAfterMs: 0 });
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
    release({ kind: "unavailable", retryAfterMs: 2_000 });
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
    expect(sync.state).toEqual({ status: "error", reason: "unavailable" });
    await timer.advance(4_000);
    expect(sync.state).toEqual({ status: "saved" });
  });
});

describe("refus du serveur", () => {
  it("401 : rien n'est perdu ; reconnecté, tout part au retour sur la page ou à la commande suivante", async () => {
    gateway.answer({ kind: "signedOut" }, { kind: "signedOut" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "expired" });
    expect(timer.pending).toBe(0);
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(sync.state).toEqual({ status: "expired" });
    sync.retry();
    await settle();
    expect(sentLines()).toEqual([["a", "b"], ["a", "b", "c"], ["a", "b", "c"]]);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it.each(["invalid", "tooLong", "tooHeavy"] as const)("%s : pas de nouvel essai avant la commande suivante", async (kind) => {
    gateway.answer({ kind });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: kind });
    expect(timer.pending).toBe(0);
    sync.retry();
    sync.flush();
    await settle();
    expect(gateway.saves).toHaveLength(1);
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

  it.each(["restarted", "otherPlayer"] as const)("409, %s : plus rien n'est envoyé ni gardé", async (kind) => {
    gateway.answer({ kind });
    sync.schedule(run("a", "b"));
    await settle();
    expect(sync.state).toEqual({ status: "error", reason: kind });
    sync.schedule(run("a", "b", "c"));
    sync.retry();
    sync.flush();
    await settle();
    expect(gateway.saves).toHaveLength(1);
    expect(await sync.unsavedRun()).toBeNull();
  });
});

describe("page masquée ou quittée", () => {
  it("n'attend pas l'essai prévu", async () => {
    gateway.answer({ kind: "unavailable", retryAfterMs: 0 });
    sync.schedule(run("a", "b"));
    await settle();
    sync.flush();
    sync.flush();
    await settle();
    expect(sentLines()).toEqual([["a", "b"], ["a", "b"]]);
    expect(timer.pending).toBe(0);
  });

  it("envoi en cours : ce qui a été tapé après lui part à côté, une seule fois", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.flush();
    expect(gateway.saves).toHaveLength(1);
    sync.schedule(run("a", "b", "c"));
    sync.flush();
    sync.flush();
    expect(sentLines()).toEqual([["a", "b"], ["a", "b", "c"]]);
    // La page est restée ouverte : la suite normale confirme la partie la plus récente.
    release();
    await settle();
    expect(sentLines().at(-1)).toEqual(["a", "b", "c"]);
    expect(sync.state).toEqual({ status: "saved" });
  });

  it.each(["restarted", "otherPlayer"] as const)("409 (%s) sur un envoi à côté : plus aucun envoi ensuite", async (kind) => {
    const release = gateway.hold();
    gateway.answer({ kind });
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    sync.flush();
    await settle();
    release();
    await settle();
    expect(gateway.saves).toHaveLength(2);
    expect(sync.state).toEqual({ status: "error", reason: kind });
  });
});

describe("écran quitté puis rouvert", () => {
  it("rien à garder quand le serveur a tout", async () => {
    expect(await sync.unsavedRun()).toBeNull();
    sync.schedule(run("a", "b"));
    await settle();
    expect(await sync.unsavedRun()).toBeNull();
  });

  it("garde ce qui n'est pas enregistré et continue d'essayer ; rouvert, reprend le même suivi", async () => {
    gateway.answer({ kind: "unavailable", retryAfterMs: 2_000 });
    sync.schedule(run("a", "b"));
    await settle();
    expect(await sync.unsavedRun()).toEqual(run("a", "b"));
    sync.start(run("a", "b"), onStartedAt);
    await settle();
    expect(gateway.saves).toHaveLength(2);
    expect(await sync.unsavedRun()).toBeNull();
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("rouvert pendant un envoi : une seule requête à la fois, puis la suite", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.start(run("a", "b"), onStartedAt);
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(gateway.saves).toHaveLength(1);
    release();
    await settle();
    expect(sentLines()).toEqual([["a", "b"], ["a", "b", "c"]]);
  });

  it("début changé par le serveur : la partie gardée le reprend", async () => {
    const other = "2026-12-01T08:00:00.000Z";
    gateway.answer({ kind: "saved", startedAt: other }, { kind: "unavailable", retryAfterMs: 0 });
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(gateway.saves.at(-1)?.startedAt).toBe(other);
    expect(await sync.unsavedRun()).toEqual({ ...run("a", "b", "c"), startedAt: other });
  });

  it("partie recommencée ailleurs : celle du serveur fait foi", async () => {
    gateway.answer({ kind: "restarted" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(await sync.unsavedRun()).toBeNull();
    sync.start(run("x"), onStartedAt);
    expect(sync.state).toEqual({ status: "idle" });
    sync.schedule(run("x", "y"));
    await settle();
    expect(sentLines().at(-1)).toEqual(["x", "y"]);
  });

  it("rouvert pendant « Recommencer » : attend de savoir si la partie est effacée", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    const reset = sync.reset();
    let held: unknown = "en attente";
    const reading = sync.unsavedRun().then((value) => (held = value));
    await settle();
    expect(held).toBe("en attente");
    release({ kind: "unavailable", retryAfterMs: 0 });
    await Promise.all([reset, reading]);
    expect(held).toBeNull();
  });

});

describe("recommencer", () => {
  it("attend l'envoi en cours, efface la partie, puis n'envoie plus l'ancienne", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    const reset = sync.reset();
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
    const reset = sync.reset();
    sync.schedule(run("a", "b"));
    expect(await reset).toBe(false);
    expect(sentLines()).toEqual([["a", "b"]]);
    expect(sync.state).toEqual({ status: "error", reason: "resetFailed" });
  });

  it("session expirée : lien de connexion", async () => {
    gateway.resetError = new SignedOutError();
    expect(await sync.reset()).toBe(false);
    expect(sync.state).toEqual({ status: "expired" });
  });

  it("autre joueur connecté : rien n'est effacé, et plus rien n'est envoyé", async () => {
    gateway.resetError = new OtherPlayerError();
    expect(await sync.reset()).toBe(false);
    expect(sync.state).toEqual({ status: "error", reason: "otherPlayer" });
    sync.schedule(run("a", "b"));
    await settle();
    expect(gateway.saves).toEqual([]);
  });

  it("page masquée pendant « Recommencer » : l'ancienne partie ne part plus", async () => {
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    const reset = sync.reset();
    sync.schedule(run("a", "b", "c"));
    sync.flush();
    release();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    gateway.resetting = promise;
    await settle();
    sync.flush();
    resolve(undefined);
    expect(await reset).toBe(true);
    expect(sentLines()).toEqual([["a", "b"]]);
  });

  it("attend aussi l'envoi parti à côté, dont la réponse tardive ne touche pas la partie suivante", async () => {
    const releaseFirst = gateway.hold();
    const releaseBeside = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    sync.flush();
    const reset = sync.reset();
    releaseFirst();
    await settle();
    expect(gateway.resets).toEqual([]);
    releaseBeside({ kind: "restarted" });
    expect(await reset).toBe(true);
    sync.start(run(), onStartedAt);
    await settle();
    expect(sync.state).toEqual({ status: "idle" });
    sync.schedule(run("n"));
    await settle();
    expect(sentLines().at(-1)).toEqual(["n"]);
  });

  it("page masquée deux fois pendant le même envoi : attend les deux envois partis à côté", async () => {
    const [release, releaseHidden, releaseLeft] = [gateway.hold(), gateway.hold(), gateway.hold()];
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    sync.flush();
    sync.schedule(run("a", "b", "c", "d"));
    sync.flush();
    expect(gateway.saves).toHaveLength(3);
    const reset = sync.reset();
    release();
    releaseLeft();
    await settle();
    expect(gateway.resets).toEqual([]);
    releaseHidden();
    expect(await reset).toBe(true);
    expect(gateway.resets).toEqual([KEY.missionId]);
  });

  it("envoi à côté encore sans réponse quand la partie est rouverte : ignoré par la suivante", async () => {
    const release = gateway.hold();
    const releaseBeside = gateway.hold();
    sync.schedule(run("a", "b"));
    sync.schedule(run("a", "b", "c"));
    sync.flush();
    release({ kind: "restarted" });
    await settle();
    sync.start(run("x"), onStartedAt);
    releaseBeside({ kind: "restarted" });
    await settle();
    expect(sync.state).toEqual({ status: "idle" });
    sync.schedule(run("x", "y"));
    await settle();
    expect(sync.state).toEqual({ status: "saved" });
  });

  it("autre début reçu pendant « Recommencer » : pas de partie rejouée pour rien, et il est gardé en cas d'échec", async () => {
    const other = "2026-12-01T08:00:00.000Z";
    const release = gateway.hold();
    sync.schedule(run("a", "b"));
    gateway.resetError = new ServiceUnavailableError();
    const reset = sync.reset();
    sync.schedule(run("a", "b", "c"));
    release({ kind: "saved", startedAt: other });
    expect(await reset).toBe(false);
    expect(onStartedAt).not.toHaveBeenCalled();
    expect(gateway.saves.at(-1)).toMatchObject({ startedAt: other, lines: ["a", "b", "c"] });
  });

  it("essai prévu pendant « Recommencer » : ni envoi entre-temps, ni après", async () => {
    gateway.answer({ kind: "unavailable", retryAfterMs: 0 });
    sync.schedule(run("a", "b"));
    await settle();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    gateway.resetting = promise;
    const reset = sync.reset();
    await timer.advance(2_000);
    resolve(undefined);
    expect(await reset).toBe(true);
    await timer.advance(60_000);
    expect(gateway.saves).toHaveLength(1);
  });

  it("échec après un 409 : la sauvegarde reste arrêtée", async () => {
    gateway.answer({ kind: "restarted" });
    sync.schedule(run("a", "b"));
    await settle();
    gateway.resetError = new ServiceUnavailableError();
    expect(await sync.reset()).toBe(false);
    sync.schedule(run("a", "b", "c"));
    await settle();
    expect(gateway.saves).toHaveLength(1);
  });
});
