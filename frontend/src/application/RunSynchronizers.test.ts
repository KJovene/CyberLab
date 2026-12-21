import { expect, it } from "vitest";
import type { SavedAction } from "@/domain/generated";
import { RunSynchronizers } from "./RunSynchronizers";
import { FakeTimer, settle } from "./testing/FakeTimer";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const run = (...lines: string[]) => ({ startedAt: "2026-12-08T13:32:00.000Z", actions: lines.map((line): SavedAction => ({ type: "cmd", line })) });
const key = (playerId: string, missionId = "initiation") => ({ playerId, missionId });

function setup() {
  const gateway = new ScriptedRunGateway();
  return { gateway, saves: new RunSynchronizers(gateway, new FakeTimer()) };
}

it("garde un suivi par joueur et par mission", () => {
  const { saves } = setup();
  const sync = saves.of(key("alice"));
  expect(saves.of(key("alice"))).toBe(sync);
  expect(saves.of(key("alice", "autre"))).not.toBe(sync);
  expect(saves.of(key("zoe"))).not.toBe(sync);
});

it("autre joueur : ne voit pas ce que le premier n'avait pas enregistré, et enregistre sous son nom", async () => {
  const { gateway, saves } = setup();
  gateway.answer({ kind: "unavailable", retryAfterMs: 0 });
  saves.of(key("zoe")).start(run(), () => {});
  saves.of(key("zoe")).schedule(run("z"));
  await settle();
  const alice = saves.of(key("alice"));
  expect(await alice.unsavedRun()).toBeNull();
  alice.start(run(), () => {});
  alice.schedule(run("a"));
  await settle();
  expect(gateway.saves.map((save) => [save.playerId, save.lines])).toEqual([["zoe", ["z"]], ["alice", ["a"]]]);
});

it.each(["retry", "flush"] as const)("%s : concerne toutes les missions", async (method) => {
  const { gateway, saves } = setup();
  const missions = ["initiation", "autre"];
  gateway.answer(...missions.map(() => ({ kind: "unavailable" as const, retryAfterMs: 0 })));
  for (const id of missions) {
    saves.of(key("alice", id)).start(run(), () => {});
    saves.of(key("alice", id)).schedule(run(id));
  }
  await settle();
  saves[method]();
  await settle();
  expect(gateway.saves.slice(2).map((save) => save.missionId)).toEqual(missions);
});
