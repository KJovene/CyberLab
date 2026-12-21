import { beforeEach, describe, expect, it } from "vitest";
import type { MissionDto } from "@/domain/generated";
import { ServiceUnavailableError, SignedOutError, UnknownMissionError } from "./errors";
import { LoadMission } from "./LoadMission";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const MISSION = { id: "initiation", title: "Premier contact", briefing: "Lis.", scope: ["10.10.0.10"] };
const run = { readable: true as const, startedAt: "2026-12-08T13:32:00.000Z", actions: [] };

let runs: ScriptedRunGateway;
let listError: Error | null;
let loadMission: LoadMission;

beforeEach(() => {
  runs = new ScriptedRunGateway();
  listError = null;
  const missions = {
    list: async () => {
      if (listError) throw listError;
      return { totalXp: 0, maxXp: 0, rank: { current: { id: "r", label: "R", minXp: 0 }, next: null, progress: 0 }, missions: [MISSION as MissionDto] };
    },
  };
  loadMission = new LoadMission(missions, runs);
});

describe("LoadMission", () => {
  it("donne la mission et la partie enregistrée", async () => {
    runs.stored = run;
    expect(await loadMission.execute("initiation")).toEqual({ kind: "open", mission: MISSION, run });
  });

  it("mission absente du catalogue ou refusée par le serveur : inconnue", async () => {
    expect(await loadMission.execute("autre")).toEqual({ kind: "unknown" });
    runs.loadError = new UnknownMissionError("autre");
    expect(await loadMission.execute("autre")).toEqual({ kind: "unknown" });
  });

  it("sans session : à connecter, même si l'autre lecture échoue autrement", async () => {
    listError = new SignedOutError();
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
});
