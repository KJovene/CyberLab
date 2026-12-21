import { expect, it } from "vitest";
import type { SavedAction } from "@/domain/generated";
import { RunSynchronizers } from "./RunSynchronizers";
import { ALICE, FakeSessions, ZOE } from "./testing/FakeSessions";
import { FakeTimer, settle } from "./testing/FakeTimer";
import { ScriptedRunGateway } from "./testing/ScriptedRunGateway";

const run = (...lines: string[]) => ({ startedAt: "2026-12-08T13:32:00.000Z", actions: lines.map((line): SavedAction => ({ type: "cmd", line })) });

function setup() {
  const gateway = new ScriptedRunGateway();
  const timer = new FakeTimer();
  const saves = new RunSynchronizers(gateway, new FakeSessions(), timer);
  saves.signedIn(ALICE.id);
  return { gateway, timer, saves };
}

it("garde le même suivi pour une mission tant que le joueur ne change pas", () => {
  const { saves } = setup();
  const sync = saves.of("initiation");
  saves.signedIn(ALICE.id);
  expect(saves.of("initiation")).toBe(sync);
  expect(saves.of("autre")).not.toBe(sync);
});

it("autre joueur : ce qui restait à enregistrer n'est jamais envoyé sous son nom", async () => {
  const { gateway, timer, saves } = setup();
  gateway.answer({ kind: "unreachable" });
  const sync = saves.of("initiation");
  sync.start(run(), () => {});
  sync.schedule(run("a"));
  await settle();
  saves.signedIn(ZOE.id);
  await timer.advance(60_000);
  saves.retry();
  await settle();
  expect(gateway.saves).toHaveLength(1);
  expect(await saves.of("initiation").unsavedRun()).toBeNull();
});

it.each(["retry", "flush"] as const)("%s : concerne toutes les missions", async (method) => {
  const { gateway, saves } = setup();
  gateway.answer({ kind: "unreachable" }, { kind: "unreachable" });
  for (const id of ["initiation", "autre"]) {
    saves.of(id).start(run(), () => {});
    saves.of(id).schedule(run(id));
  }
  await settle();
  saves[method]();
  await settle();
  expect(gateway.saves.slice(2).map((save) => save.missionId)).toEqual(["initiation", "autre"]);
});

it("sans joueur connu, aucune partie ne peut être suivie", () => {
  const saves = new RunSynchronizers(new ScriptedRunGateway(), new FakeSessions(), new FakeTimer());
  expect(() => saves.of("initiation")).toThrow();
});
