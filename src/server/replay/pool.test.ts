import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { RunAction } from "@/engine/game/runActions";
import { missions } from "@/missions";
import { cmd, EXAMPLE_RUNS, INITIATION_SOLUTION } from "../testing/exampleRuns";
import {
  MAX_CONCURRENT_REPLAYS,
  MAX_QUEUE_WAIT_MS,
  MAX_QUEUED_REPLAYS,
  REPLAY_CHILD_BUNDLE,
  REPLAY_CHILD_FLAGS,
  REPLAY_CHILD_SOURCE,
  REPLAY_CIRCUIT_FAILURES,
  REPLAY_CIRCUIT_OPEN_MS,
  REPLAY_HARD_TIMEOUT_MS,
  ReplayAbortedError,
  ReplayBusyError,
  ReplayPool,
  ReplayUnavailableError,
  defaultSpawn,
  getReplayPool,
  replayChildEntry,
  replayInWorker,
  type ReplayPoolOptions,
  type SpawnReplayChild,
} from "./pool";
import { replayRun } from "./replay";

const ROOT = process.cwd();
const STARTED_AT = "2026-12-08T09:58:30.123Z";
const input = (actions: RunAction[], missionId = "initiation") => ({ missionId, actions, startedAt: STARTED_AT });
const quiet = ["ignore", "ignore", "ignore", "ipc"] as const;

/** Processus de test (`testing/hostile-child.ts`, par tsx) : moteur réel précédé de lignes hostiles. */
const spawnedFlags: (readonly string[])[] = [];
const children: ChildProcess[] = [];
const hostileSpawn: SpawnReplayChild = (flags) => {
  spawnedFlags.push(flags);
  const child = fork(join(ROOT, "src/server/replay/testing/hostile-child.ts"), [], { execArgv: ["--import", "tsx", ...flags], stdio: [...quiet] });
  children.push(child);
  return child;
};

const pools: ReplayPool[] = [];
const hostilePool = (opts: ReplayPoolOptions = {}) => {
  const pool = new ReplayPool({ spawn: hostileSpawn, ...opts });
  pools.push(pool);
  return pool;
};
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
  spawnedFlags.length = 0;
  children.length = 0;
  vi.restoreAllMocks();
});

const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
/** Le processus de test (hôte du pool) est toujours vivant. */
const hostAlive = () => expect(() => process.kill(process.pid, 0)).not.toThrow();

describe("constantes du rejeu isolé", () => {
  it("limites des processus de rejeu, délai dur, concurrence, file et disjoncteur", () => {
    expect(REPLAY_CHILD_FLAGS).toEqual(["--max-old-space-size=256", "--max-semi-space-size=16", "--stack-size=3900"]);
    expect(REPLAY_HARD_TIMEOUT_MS).toBe(5000);
    expect(MAX_CONCURRENT_REPLAYS).toBe(2);
    expect(MAX_QUEUED_REPLAYS).toBe(16);
    expect(MAX_QUEUE_WAIT_MS).toBe(15_000);
    expect([REPLAY_CIRCUIT_FAILURES, REPLAY_CIRCUIT_OPEN_MS]).toEqual([3, 30_000]);
  });

  it("le pool du serveur utilise ces limites et le processus de production", () => {
    expect(getReplayPool().options).toMatchObject({
      maxProcesses: MAX_CONCURRENT_REPLAYS,
      maxQueued: MAX_QUEUED_REPLAYS,
      maxQueueWaitMs: MAX_QUEUE_WAIT_MS,
      hardTimeoutMs: REPLAY_HARD_TIMEOUT_MS,
      childFlags: REPLAY_CHILD_FLAGS,
      spawn: defaultSpawn,
      // Hors `next dev`, les processus servent plusieurs sauvegardes.
      reuseProcesses: true,
    });
    expect(getReplayPool()).toBe(getReplayPool());
  });

  it("point d'entrée : le fichier compilé à côté de server.js en production, la source par tsx ailleurs", () => {
    expect(replayChildEntry("production", "/app")).toEqual({ file: join("/app", REPLAY_CHILD_BUNDLE), execArgv: [] });
    expect(replayChildEntry("development", "/projet")).toEqual({ file: join("/projet", REPLAY_CHILD_SOURCE), execArgv: ["--import", "tsx"] });
    expect(replayChildEntry("test", "/projet").file).toBe(join("/projet", REPLAY_CHILD_SOURCE));
  });

  it("chaque processus est lancé avec les limites de mémoire et de pile", async () => {
    const pool = hostilePool();
    await pool.run(input(INITIATION_SOLUTION));
    expect(spawnedFlags).toEqual([REPLAY_CHILD_FLAGS]);
  });
});

describe("replayInWorker (processus de production, source par tsx)", () => {
  it.each(EXAMPLE_RUNS.map(([id, actions], i) => [`${id} #${i}`, id, actions] as const))(
    "%s : même résultat via le processus de rejeu qu'en direct",
    async (_name, id, actions) => {
      const direct = replayRun(input(actions, id), missions);
      const isolated = await replayInWorker(input(actions, id));
      expect(isolated).toEqual(direct);
      // Valeurs plates, sérialisables (aucun objet du moteur).
      expect(JSON.parse(JSON.stringify(isolated))).toEqual(isolated);
    },
  );

  it("dépassement du budget coopératif dans le processus : ReplayBudgetError dans le serveur", async () => {
    await expect(replayInWorker({ ...input(INITIATION_SOLUTION), budgetMs: -1 })).rejects.toBeInstanceOf(ReplayBudgetError);
  });

  it("mission inconnue : erreur ordinaire", async () => {
    await expect(replayInWorker(input([], "inconnue"))).rejects.toThrow(/Mission inconnue/);
  });
});

describe("processus de production compilé (scripts/build-replay-child.mjs)", () => {
  let dir: string;
  let bundle: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "cyberlab-replay-"));
    bundle = join(dir, REPLAY_CHILD_BUNDLE);
    execFileSync(process.execPath, [join(ROOT, "scripts/build-replay-child.mjs"), bundle], { stdio: "ignore" });
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(EXAMPLE_RUNS.map(([id, actions], i) => [`${id} #${i}`, id, actions] as const))(
    "%s : même résultat via le fichier compilé (sans tsx) qu'en direct",
    async (_name, id, actions) => {
      const spawn: SpawnReplayChild = (flags) => fork(bundle, [], { execArgv: [...flags], env: { NODE_ENV: "production" }, stdio: [...quiet] });
      const pool = new ReplayPool({ spawn });
      pools.push(pool);
      expect(await pool.run(input(actions, id))).toEqual(replayRun(input(actions, id), missions));
    },
  );
});

describe("ReplayPool : défauts du moteur contenus dans le processus de rejeu", () => {
  it.each(["__memoire__", "__map__", "__tableau__", "__join__"])(
    "%s : le processus meurt sur sa limite de mémoire, le serveur survit et sert la sauvegarde suivante",
    async (line) => {
      // Délai dur large : c'est la limite de mémoire qui doit arrêter le processus.
      const pool = hostilePool({ hardTimeoutMs: 20_000 });
      const heapBefore = process.memoryUsage().heapUsed;
      const error = await settle(pool.run(input([cmd(line)])));
      expect(error).toBeInstanceOf(ReplayAbortedError);
      expect((error as ReplayAbortedError).reason).toBe("memory");
      hostAlive();
      expect(process.memoryUsage().heapUsed - heapBefore).toBeLessThan(64 * 1024 * 1024);
      expect(pool.stats()).toMatchObject({ processes: 0, active: 0, queued: 0, failed: 1 });
      await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
      expect(pool.stats()).toMatchObject({ spawned: 2 });
    },
    30_000,
  );

  it.each(["__boucle__", "__regex__"])(
    "%s : le délai dur tue le processus (SIGKILL), le suivant traite la sauvegarde suivante",
    async (line) => {
      const pool = hostilePool({ hardTimeoutMs: 400 });
      await pool.run(input([])); // processus prêt : le délai ne compte que le rejeu
      const [child] = children;
      const t0 = performance.now();
      const error = await settle(pool.run(input([cmd(line)])));
      const elapsed = performance.now() - t0;
      expect(error).toBeInstanceOf(ReplayAbortedError);
      expect((error as ReplayAbortedError).reason).toBe("timeout");
      // Les minuteries de Node peuvent se déclencher un peu avant l'heure mesurée par performance.now().
      expect(elapsed).toBeGreaterThanOrEqual(395);
      // Borne haute large (25 fois le délai) : la machine peut être chargée ; la raison « timeout » prouve
      // que c'est bien le délai dur qui a arrêté le processus.
      expect(elapsed).toBeLessThan(10_000);
      await new Promise((r) => (child.signalCode ? r(null) : child.once("exit", r)));
      expect(child.signalCode).toBe("SIGKILL");
      hostAlive();
      await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
    },
    30_000,
  );

  it("le délai dur ne compte ni la file ni le démarrage", async () => {
    const pool = hostilePool({ maxProcesses: 1, hardTimeoutMs: 1500 });
    const first = pool.run(input([cmd("__pause__ 1000")]));
    const second = pool.run(input([cmd("__pause__ 1000")]));
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
  });

  it("erreur ordinaire du moteur : rejetée avec sa pile d'origine, le processus reste en service", async () => {
    const pool = hostilePool();
    const error = await settle(pool.run(input([cmd("__plante__")])));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("défaut du moteur de test");
    expect((error as Error).stack).toContain("hostile-child");
    await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
    expect(pool.stats()).toMatchObject({ spawned: 1, processes: 1 });
  });

  it("processus arrêté sans réponse pendant un rejeu : refus (crash), remplacé ensuite", async () => {
    const pool = hostilePool();
    const error = await settle(pool.run(input([cmd("__sortie__")])));
    expect(error).toBeInstanceOf(ReplayAbortedError);
    expect((error as ReplayAbortedError).reason).toBe("crash");
    await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
  });

  it("le processus de rejeu s'arrête de lui-même quand le serveur disparaît (canal IPC fermé)", async () => {
    const pool = hostilePool();
    await pool.run(input([]));
    const [child] = children;
    const exited = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
    child.disconnect();
    expect(await exited).toBe(0);
  });
});

describe("ReplayPool : démarrage impossible (point d'entrée absent ou cassé)", () => {
  const brokenSpawn: SpawnReplayChild = (flags) =>
    fork(join(ROOT, "src/server/replay/testing/absent.cjs"), [], { execArgv: [...flags], stdio: [...quiet] });

  it("échec synchrone du lancement : sauvegarde refusée (503), message d'exploitation, aucune exception non rattrapée", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const pool = new ReplayPool({
      spawn: () => {
        throw new Error("point d'entrée introuvable : /app/replay-child.cjs");
      },
    });
    pools.push(pool);
    await expect(pool.run(input([]))).rejects.toBeInstanceOf(ReplayUnavailableError);
    expect(log).toHaveBeenCalledWith("[cyberlab] processus de rejeu indisponible : point d'entrée introuvable : /app/replay-child.cjs");
  });

  it("échec synchrone pendant la reprise de la file (après un rejeu) : la sauvegarde en attente est refusée", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const pool = hostilePool({
      maxProcesses: 1,
      reuseProcesses: false,
      spawn: (flags) => {
        if (++calls > 1) throw new Error("plus de processus");
        return hostileSpawn(flags);
      },
    });
    const first = pool.run(input([cmd("__pause__ 300")]));
    const second = pool.run(input([]));
    expect(pool.stats()).toMatchObject({ active: 1, queued: 1 });
    await expect(first).resolves.toMatchObject({ done: 0 });
    await expect(second).rejects.toBeInstanceOf(ReplayUnavailableError);
    expect(pool.stats()).toMatchObject({ queued: 0, active: 0 });
  });

  it("disjoncteur : après 3 échecs de démarrage, refus immédiat sans lancer de processus, puis nouvel essai", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let spawned = 0;
    const pool = new ReplayPool({ spawn: (f) => (spawned++, brokenSpawn(f)), circuitOpenMs: 300 });
    pools.push(pool);
    for (let i = 0; i < 3; i++) await expect(pool.run(input([]))).rejects.toBeInstanceOf(ReplayUnavailableError);
    expect(spawned).toBe(3);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[cyberlab\] processus de rejeu indisponible : 3 échecs de démarrage consécutifs/));
    // Refus immédiat : rejeté avant la prochaine minuterie (aucun processus lancé, aucune attente), quelle que
    // soit la charge de la machine.
    const refused = settle(pool.run(input([])));
    const first = await Promise.race([refused, new Promise((r) => setTimeout(() => r("minuterie"), 0))]);
    expect(first).toBeInstanceOf(ReplayUnavailableError);
    expect(spawned).toBe(3);
    await new Promise((r) => setTimeout(r, 350));
    await expect(pool.run(input([]))).rejects.toBeInstanceOf(ReplayUnavailableError);
    expect(spawned).toBe(4);
  });

  it("un démarrage réussi remet le compteur d'échecs à zéro", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let n = 0;
    const pool = hostilePool({ reuseProcesses: false, spawn: (f) => (++n % 3 === 0 ? hostileSpawn(f) : brokenSpawn(f)) });
    for (let i = 0; i < 2; i++) await expect(pool.run(input([]))).rejects.toBeInstanceOf(ReplayUnavailableError);
    await expect(pool.run(input([]))).resolves.toMatchObject({ done: 0 });
    expect(pool.stats().startupFailures).toBe(0);
  });
});

describe("ReplayPool : processus fautif (messages mal formés)", () => {
  const malformedPool = (mode: string) => {
    const pool = new ReplayPool({
      spawn: (flags) => fork(join(ROOT, "src/server/replay/testing/malformed-child.mjs"), [mode], { execArgv: [...flags], stdio: [...quiet] }),
    });
    pools.push(pool);
    return pool;
  };

  it.each(["garbage", "null", "wrongid", "okNoResult", "badResult", "okNotBoolean", "badError", "unknownKind"])(
    "%s : rejeu rejeté tout de suite (erreur interne), processus tué, aucune exception dans le serveur",
    async (mode) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const uncaught = vi.fn();
      process.on("uncaughtException", uncaught);
      try {
        const pool = malformedPool(mode);
        const error = await settle(pool.run(input([])));
        expect(error).toBeInstanceOf(Error);
        // Rejeté comme fautif, pas par le délai dur (ReplayAbortedError « timeout ») : la sauvegarde ne reste
        // jamais « en cours ».
        expect(error).not.toBeInstanceOf(ReplayAbortedError);
        expect((error as Error).message).toMatch(/^Processus de rejeu fautif : /);
        expect(pool.stats()).toMatchObject({ processes: 0, active: 0, failed: 1 });
        expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[cyberlab\] processus de rejeu fautif : /));
        expect(uncaught).not.toHaveBeenCalled();
        hostAlive();
      } finally {
        process.off("uncaughtException", uncaught);
      }
    },
  );

  it("« ready » répétés en masse : ignorés, le rejeu aboutit", async () => {
    await expect(malformedPool("flood").run(input([]))).resolves.toMatchObject({ total: 5 });
  }, 30_000);

  it("erreur du moteur avec une pile invalide : rejetée avec son message, pile ignorée", async () => {
    const error = await settle(malformedPool("stackless").run(input([])));
    expect((error as Error).message).toBe("défaut");
    expect(typeof (error as Error).stack).toBe("string");
  });
});

describe("ReplayPool : concurrence, file et réutilisation", () => {
  it("3 sauvegardes simultanées : 2 en cours, 1 en attente, toutes traitées", async () => {
    const pool = hostilePool();
    const runs = [0, 1, 2].map(() => pool.run(input([cmd("__pause__ 300"), ...INITIATION_SOLUTION])));
    expect(pool.stats()).toMatchObject({ active: 2, queued: 1 });
    const results = await Promise.all(runs);
    expect(results.every((r) => r.captured)).toBe(true);
    expect(pool.stats()).toMatchObject({ active: 0, queued: 0, processes: 2, spawned: 2, completed: 3 });
  });

  it("file pleine : refus immédiat (ReplayBusyError), les sauvegardes acceptées aboutissent", async () => {
    const pool = hostilePool();
    const accepted = Array.from({ length: MAX_CONCURRENT_REPLAYS + MAX_QUEUED_REPLAYS }, () => pool.run(input([cmd("__pause__ 50")])));
    expect(pool.stats()).toMatchObject({ active: MAX_CONCURRENT_REPLAYS, queued: MAX_QUEUED_REPLAYS });
    await expect(pool.run(input([]))).rejects.toBeInstanceOf(ReplayBusyError);
    await expect(Promise.all(accepted)).resolves.toHaveLength(accepted.length);
    expect(pool.stats()).toMatchObject({ active: 0, queued: 0, processes: MAX_CONCURRENT_REPLAYS });
  }, 30_000);

  it("attente bornée dans la file : refus (ReplayBusyError) au-delà, la sauvegarde en cours aboutit", async () => {
    const pool = hostilePool({ maxProcesses: 1, maxQueueWaitMs: 200 });
    const first = pool.run(input([cmd("__pause__ 800")]));
    let firstSettled = false;
    void settle(first).then(() => (firstSettled = true));
    const waiting = await settle(pool.run(input([])));
    expect(waiting).toBeInstanceOf(ReplayBusyError);
    // Refus au bout de l'attente maximale (200 ms), pendant la sauvegarde en cours (pause de 800 ms) : l'ordre
    // des deux fins est vérifié plutôt qu'une durée, qui dépend de la charge de la machine.
    expect(firstSettled).toBe(false);
    expect(pool.stats()).toMatchObject({ queued: 0 });
    await expect(first).resolves.toMatchObject({ done: 0 });
  });

  it("les processus sont réutilisés d'une sauvegarde à l'autre", async () => {
    const pool = hostilePool();
    for (let i = 0; i < 4; i++) await pool.run(input(INITIATION_SOLUTION));
    expect(pool.stats()).toMatchObject({ spawned: 1, processes: 1, completed: 4 });
  });

  it("sans réutilisation (next dev : code du moteur rechargé) : un processus neuf par sauvegarde, aucun ne reste", async () => {
    const pool = hostilePool({ reuseProcesses: false });
    for (let i = 0; i < 2; i++) await pool.run(input(INITIATION_SOLUTION));
    expect(pool.stats()).toMatchObject({ spawned: 2, completed: 2, processes: 0 });
  });

  it("pool fermé : processus tués, nouvelles sauvegardes refusées", async () => {
    const pool = hostilePool();
    await pool.run(input([]));
    await pool.close();
    expect(children[0].signalCode).toBe("SIGKILL");
    await expect(pool.run(input([]))).rejects.toThrow();
  });
});
