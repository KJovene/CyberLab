import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError, SignedOutError, UnknownMissionError } from "@/application/errors";
import type { SavedAction } from "@/domain/generated";
import { HttpClient } from "./HttpClient";
import { HttpMissionGateway } from "./HttpMissionGateway";
import { HttpRunGateway } from "./HttpRunGateway";
import { HttpSessionGateway } from "./HttpSessionGateway";

const STARTED_AT = "2026-12-08T13:32:00.000Z";
const RUN_URL = "/api/missions/initiation/run";
const ACTIONS: SavedAction[] = [{ type: "cmd", line: "curl -d \"user=é&pass=🔑\"" }, { type: "note-future", details: { a: [null] } }];

const fetchMock = vi.fn<typeof fetch>();
const http = new HttpClient(fetchMock);
const reply = (status: number, body?: unknown, headers?: HeadersInit) =>
  fetchMock.mockResolvedValueOnce(new Response(body === undefined ? null : JSON.stringify(body), { status, headers }));
const offline = () => fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
const lastInit = () => fetchMock.mock.lastCall?.[1];

beforeEach(() => fetchMock.mockReset());

describe("HttpRunGateway", () => {
  const save = (options?: { leaving: boolean }) => new HttpRunGateway(http).save("initiation", STARTED_AT, ACTIONS, options);

  it("envoie toute la partie, actions inconnues comprises", async () => {
    reply(200, { startedAt: "2026-12-01T00:00:00.000Z", done: 1 });
    expect(await save()).toEqual({ kind: "saved", startedAt: "2026-12-01T00:00:00.000Z" });
    expect(fetchMock.mock.lastCall?.[0]).toBe(RUN_URL);
    expect(lastInit()).toMatchObject({ method: "PUT", keepalive: false, headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(String(lastInit()?.body))).toEqual({ actions: ACTIONS, startedAt: STARTED_AT });
  });

  it.each([
    [400, "invalid"],
    [401, "signedOut"],
    [409, "restarted"],
    [413, "tooLong"],
    [422, "tooHeavy"],
    [429, "concurrent"],
    [500, "unreachable"],
    [502, "unreachable"],
  ])("%i → %s", async (status, kind) => {
    reply(status, { error: "x" });
    expect(await save()).toEqual({ kind });
  });

  it.each([
    [{ "Retry-After": "7" }, 7_000],
    [{ "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" }, null],
    [{}, null],
  ])("503 avec %j", async (headers, retryAfterMs) => {
    reply(503, { error: "x" }, headers);
    expect(await save()).toEqual({ kind: "busy", retryAfterMs });
  });

  it("réseau coupé, ou réponse qui n'est pas celle de l'API", async () => {
    offline();
    expect(await save()).toEqual({ kind: "unreachable" });
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    expect(await save()).toEqual({ kind: "unreachable" });
  });

  it("page quittée : requête keepalive, sauf si la partie dépasse ce que le navigateur accepte", async () => {
    reply(200, { startedAt: STARTED_AT });
    await save({ leaving: true });
    expect(lastInit()?.keepalive).toBe(true);
    reply(200, { startedAt: STARTED_AT });
    // 25 000 « é » : moins de 60 000 caractères, mais plus de 60 000 octets avec l'autre moitié.
    const heavy = Array.from({ length: 70 }, (): SavedAction => ({ type: "cmd", line: "é".repeat(450) }));
    await new HttpRunGateway(http).save("initiation", STARTED_AT, heavy, { leaving: true });
    expect(lastInit()?.keepalive).toBe(false);
  });

  it("lit la partie enregistrée, absente ou illisible", async () => {
    const gateway = new HttpRunGateway(http);
    for (const stored of [null, { readable: true, startedAt: STARTED_AT, actions: ACTIONS }, { readable: false, startedAt: STARTED_AT }]) {
      reply(200, stored);
      expect(await gateway.load("initiation")).toEqual(stored);
    }
    reply(404, { error: "x" });
    await expect(gateway.load("a/b")).rejects.toBeInstanceOf(UnknownMissionError);
    expect(fetchMock.mock.lastCall?.[0]).toBe("/api/missions/a%2Fb/run");
    reply(401);
    await expect(gateway.load("initiation")).rejects.toBeInstanceOf(SignedOutError);
    offline();
    await expect(gateway.load("initiation")).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it("une lecture attend la sauvegarde en cours", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(promise);
    const gateway = new HttpRunGateway(http);
    void gateway.save("initiation", STARTED_AT, ACTIONS);
    reply(200, null);
    const loading = gateway.load("initiation");
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(new Response(JSON.stringify({ startedAt: STARTED_AT })));
    expect(await loading).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("efface la partie", async () => {
    const gateway = new HttpRunGateway(http);
    reply(204);
    await gateway.reset("initiation");
    expect(fetchMock.mock.lastCall?.[0]).toBe(RUN_URL);
    expect(lastInit()?.method).toBe("DELETE");
    reply(401);
    await expect(gateway.reset("initiation")).rejects.toBeInstanceOf(SignedOutError);
    reply(500);
    await expect(gateway.reset("initiation")).rejects.toBeInstanceOf(ServiceUnavailableError);
  });
});

describe("HttpSessionGateway", () => {
  const sessions = new HttpSessionGateway(http);
  const user = { id: "1", username: "Alice", email: "alice@example.test" };

  it("connexion", async () => {
    reply(200, { user });
    expect(await sessions.login("alice@example.test", "secret")).toEqual({ kind: "signedIn", user });
    expect(fetchMock.mock.lastCall?.[0]).toBe("/api/auth/connexion");
    expect(JSON.parse(String(lastInit()?.body))).toEqual({ email: "alice@example.test", password: "secret" });
    for (const [status, kind] of [[401, "refused"], [429, "throttled"], [400, "failed"], [500, "failed"]] as const) {
      reply(status, { error: "x" });
      expect(await sessions.login("a", "b")).toEqual({ kind });
    }
    offline();
    expect(await sessions.login("a", "b")).toEqual({ kind: "failed" });
  });

  it("session en cours et déconnexion", async () => {
    reply(200, { user });
    expect(await sessions.current()).toEqual(user);
    reply(401, { error: "x" });
    expect(await sessions.current()).toBeNull();
    offline();
    await expect(sessions.current()).rejects.toBeInstanceOf(ServiceUnavailableError);
    reply(204);
    await sessions.logout();
    expect(fetchMock.mock.lastCall?.[0]).toBe("/api/auth/deconnexion");
    expect(lastInit()?.method).toBe("POST");
  });
});

describe("HttpMissionGateway", () => {
  it("lit le catalogue", async () => {
    reply(200, { missions: [] });
    expect(await new HttpMissionGateway(http).list()).toEqual({ missions: [] });
    expect(fetchMock.mock.lastCall?.[0]).toBe("/api/missions");
    reply(401);
    await expect(new HttpMissionGateway(http).list()).rejects.toBeInstanceOf(SignedOutError);
  });
});
