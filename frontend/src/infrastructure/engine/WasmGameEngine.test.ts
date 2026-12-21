import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MissionPlayer } from "@/application/MissionPlayer";
import { RunSynchronizer } from "@/application/RunSynchronizer";
import { ALICE, FakeSessions } from "@/application/testing/FakeSessions";
import { FakeTimer, settle } from "@/application/testing/FakeTimer";
import { ScriptedRunGateway } from "@/application/testing/ScriptedRunGateway";
import type { SavedAction } from "@/domain/generated";
import * as testing from "../wasm-testing/engine";
import { WasmGameEngine } from "./WasmGameEngine";

const STARTED_AT = "2026-12-08T13:32:00.000Z";

testing.initSync({ module: readFileSync(new URL("../wasm-testing/engine_bg.wasm", import.meta.url)) });

let engine: WasmGameEngine;
const loadModule = vi.fn(async () => testing);

beforeEach(async () => {
  loadModule.mockClear();
  engine = new WasmGameEngine(loadModule);
  await engine.load();
});

/** Arrêt réel du moteur, comme une erreur interne pendant une commande de `session`. */
function crash(session: unknown): never {
  vi.spyOn(console, "error").mockImplementation(() => {});
  (session as testing.GameSession).crash();
  throw new Error("le moteur ne s'est pas arrêté");
}

describe("WasmGameEngine", () => {
  it("ne charge le module qu'une fois ; après un échec, réessaie", async () => {
    await engine.load();
    expect(loadModule).toHaveBeenCalledTimes(1);
    const failing = vi.fn(async () => testing).mockRejectedValueOnce(new Error("404"));
    const other = new WasmGameEngine(failing);
    await expect(other.load()).rejects.toThrow("404");
    await other.load();
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("joue une ligne et garde les actions inconnues dans le journal", () => {
    const foreign = { type: "note-future", texte: "à relire 🔑", details: { ligne: 3 } };
    const session = engine.restore("initiation", STARTED_AT, [foreign]);
    expect(session.execute("nmap 10.10.0.10").stdout).toContain("80/tcp");
    expect(session.actions()).toEqual([foreign, { type: "cmd", line: "nmap 10.10.0.10" }]);
    session.free();
  });

  it("mission inconnue : erreur lisible, sans arrêt du moteur", () => {
    expect(() => engine.create("absente", STARTED_AT)).toThrow("Mission inconnue : absente");
    engine.create("initiation", STARTED_AT).free();
  });

  it("après un arrêt, reset donne un moteur qui reprend la partie", async () => {
    const session = engine.create("initiation", STARTED_AT);
    session.execute("cat mission.txt");
    const journal = session.actions();
    expect(() => crash(session)).toThrow(WebAssembly.RuntimeError);
    expect(() => session.execute("whoami")).toThrow();
    await engine.reset();
    const restored = engine.restore("initiation", STARTED_AT, journal);
    expect(restored.state().done).toBe(1);
    restored.free();
  });
});

const synchronizer = (runs: ScriptedRunGateway) => new RunSynchronizer("initiation", ALICE.id, runs, new FakeSessions(), new FakeTimer());

describe("MissionPlayer avec le vrai moteur", () => {
  it("survit à un arrêt : partie restaurée sans la ligne fautive, puis terminée et sauvegardée", async () => {
    const runs = new ScriptedRunGateway();
    const player = new MissionPlayer(engine, synchronizer(runs), { now: () => new Date(STARTED_AT) });
    await player.open(null);
    player.execute("cat mission.txt");

    // Le moteur s'arrête pendant la ligne suivante.
    vi.spyOn(testing.GameSession.prototype, "execute").mockImplementationOnce(function (this: testing.GameSession) {
      return crash(this);
    });
    player.execute("whoami");
    await settle();
    expect(player.getSnapshot()).toMatchObject({ phase: "playing", engineStopped: true, game: { history: ["cat mission.txt"] } });

    const rest = [
      "nmap 10.10.0.10",
      "curl http://10.10.0.10/",
      'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
      "submit CYBERLAB{premier_contact_reussi}",
    ];
    for (const line of rest) player.execute(line);
    await settle();
    expect(player.getSnapshot()).toMatchObject({ phase: "playing", engineStopped: false, game: { state: { phase: "captured", done: 5 } } });
    expect(runs.saves.at(-1)?.lines).toEqual(["cat mission.txt", ...rest]);
    player.close();
  });

  it("partie enregistrée que le moteur refuse : illisible, puis recommencée", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const player = new MissionPlayer(engine, synchronizer(new ScriptedRunGateway()), { now: () => new Date(STARTED_AT) });
    const actions: SavedAction[] = [{ type: "cmd", line: "whoami" }];
    await player.open({ readable: true, startedAt: "hier", actions });
    expect(player.getSnapshot().phase).toBe("unreadable");
    await player.restart();
    expect(player.getSnapshot().phase).toBe("playing");
    player.close();
  });
});
