import { beforeEach, describe, expect, it } from "vitest";
import type { MissionDto } from "@/domain/generated";
import { ServiceUnavailableError, SignedOutError, UnknownMissionError } from "./errors";
import { LoadMission } from "./LoadMission";
import { RunSynchronizers } from "./RunSynchronizers";
import { ALICE, FakeSessions, ZOE } from "./testing/FakeSessions";
import { FakeTimer, settle } from "./testing/FakeTimer";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const MISSION = { id: "initiation", title: "Premier contact", briefing: "Lis.", scope: ["10.10.0.10"] };
const run = { readable: true as const, startedAt: "2026-12-08T13:32:00.000Z", actions: [] };

let runs: ScriptedRunGateway;
let sessions: FakeSessions;
let saves: RunSynchronizers;
let listError: Error | null;
let loadMission: LoadMission;

beforeEach(() => {
  runs = new ScriptedRunGateway();
  sessions = new FakeSessions();
  saves = new RunSynchronizers(runs, new FakeTimer());
  listError = null;
  const missions = {
    list: async () => {
      if (listError) throw listError;
      return { totalXp: 0, maxXp: 0, rank: { current: { id: "r", label: "R", minXp: 0 }, next: null, progress: 0 }, missions: [MISSION as MissionDto] };
    },
  };
  loadMission = new LoadMission(sessions, missions, runs, saves);
});

describe("LoadMission", () => {
  it("donne la mission et la partie enregistrée", async () => {
    runs.stored = run;
    expect(await loadMission.execute("initiation")).toEqual({ kind: "open", playerId: ALICE.id, mission: MISSION, run });
  });

  it("mission absente du catalogue ou refusée par le serveur : inconnue", async () => {
    expect(await loadMission.execute("autre")).toEqual({ kind: "unknown" });
    runs.loadError = new UnknownMissionError("autre");
    expect(await loadMission.execute("autre")).toEqual({ kind: "unknown" });
  });

  it("sans session, ou expirée entre-temps : à connecter", async () => {
    listError = new SignedOutError();
    expect(await loadMission.execute("initiation")).toEqual({ kind: "signedOut" });
    sessions.user = null;
    listError = null;
    expect(await loadMission.execute("initiation")).toEqual({ kind: "signedOut" });
  });

  it("réseau coupé : indisponible", async () => {
    runs.loadError = new ServiceUnavailableError();
    expect(await loadMission.execute("initiation")).toEqual({ kind: "unavailable" });
  });

  it("une erreur imprévue n'est pas cachée", async () => {
    runs.loadError = new TypeError("bogue");
    await expect(loadMission.execute("initiation")).rejects.toThrow("bogue");
  });

  describe("partie pas encore enregistrée", () => {
    const record = { startedAt: run.startedAt, actions: [{ type: "cmd" as const, line: "echo B" }] };
    beforeEach(async () => {
      runs.stored = run;
      await loadMission.execute("initiation");
      runs.answer({ kind: "unavailable", retryAfterMs: 0 });
      saves.of({ playerId: ALICE.id, missionId: "initiation" }).start(run, () => {});
      saves.of({ playerId: ALICE.id, missionId: "initiation" }).schedule(record);
      await settle();
    });

    it("est rouverte à la place de celle du serveur, plus ancienne", async () => {
      expect(await loadMission.execute("initiation")).toMatchObject({ kind: "open", run: { readable: true, ...record } });
    });

    it("n'est pas montrée à un autre joueur", async () => {
      sessions.user = ZOE;
      expect(await loadMission.execute("initiation")).toMatchObject({ kind: "open", playerId: ZOE.id, run });
    });

    it("attend le joueur le temps de sa reconnexion", async () => {
      sessions.user = null;
      expect(await loadMission.execute("initiation")).toEqual({ kind: "signedOut" });
      sessions.user = ALICE;
      expect(await loadMission.execute("initiation")).toMatchObject({ run: record });
    });
  });
});
