import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker, type WorkerOptions } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { ReplayBudgetError } from "@/engine/game/missionRun";
import type { RunAction } from "@/engine/game/runActions";
import { missions } from "@/missions";
import { cmd, EXAMPLE_RUNS, INITIATION_SOLUTION } from "../testing/exampleRuns";
import {
  MAX_CONCURRENT_REPLAYS,
  MAX_QUEUED_REPLAYS,
  REPLAY_HARD_TIMEOUT_MS,
  REPLAY_RESOURCE_LIMITS,
  ReplayAbortedError,
  ReplayBusyError,
  ReplayPool,
  defaultSpawn,
  getReplayPool,
  replayInWorker,
  type ReplayPoolOptions,
} from "./pool";
import { replayRun } from "./replay";

const STARTED_AT = "2026-12-08T09:58:30.123Z";
const input = (actions: RunAction[], missionId = "initiation") => ({ missionId, actions, startedAt: STARTED_AT });

/** Worker de test (`testing/hostile-worker.ts`) : moteur réel précédé de lignes hostiles. */
const spawned: WorkerOptions[] = [];
const hostileSpawn = (options: WorkerOptions) => {
  spawned.push(options);
  return new Worker(new URL("./testing/hostile-worker.ts", import.meta.url), options);
};

const pools: ReplayPool[] = [];
const hostilePool = (opts: ReplayPoolOptions = {}) => {
  const pool = new ReplayPool({ spawn: hostileSpawn, ...opts });
  pools.push(pool);
  return pool;
};
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
  spawned.length = 0;
});

const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("condition jamais remplie");
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe("constantes du rejeu isolé", () => {
  it("limites du worker, délai dur, concurrence et file", () => {
    expect(REPLAY_RESOURCE_LIMITS).toEqual({ maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 });
    expect(REPLAY_HARD_TIMEOUT_MS).toBe(5000);
    expect(MAX_CONCURRENT_REPLAYS).toBe(2);
    expect(MAX_QUEUED_REPLAYS).toBe(16);
  });

  it("le pool de production utilise ces limites et le worker de production", () => {
    expect(getReplayPool().options).toMatchObject({
      maxWorkers: MAX_CONCURRENT_REPLAYS,
      maxQueued: MAX_QUEUED_REPLAYS,
      hardTimeoutMs: REPLAY_HARD_TIMEOUT_MS,
      resourceLimits: REPLAY_RESOURCE_LIMITS,
      spawn: defaultSpawn,
      // Hors `next dev`, les workers servent plusieurs sauvegardes.
      reuseWorkers: true,
    });
    expect(getReplayPool()).toBe(getReplayPool());
  });

  it("forme du lancement reconnue par Turbopack (worker compilé et tracé dans le build standalone)", () => {
    // Avec une variable en second argument, Turbopack copie worker.ts tel quel au lieu de le compiler.
    const source = readFileSync(fileURLToPath(new URL("./pool.ts", import.meta.url)), "utf8");
    expect(source).toMatch(/new Worker\(new URL\("\.\/worker\.ts", import\.meta\.url\), \{/);
  });

  it("chaque worker est lancé avec les limites de mémoire", async () => {
    const pool = hostilePool();
    await pool.run(input(INITIATION_SOLUTION));
    expect(spawned).toHaveLength(1);
    expect(spawned[0].resourceLimits).toEqual(REPLAY_RESOURCE_LIMITS);
  });
});

describe("replayInWorker (worker de production)", () => {
  it.each(EXAMPLE_RUNS.map(([id, actions], i) => [`${id} #${i}`, id, actions] as const))(
    "%s : même résultat via le worker qu'en direct",
    async (_name, id, actions) => {
      const direct = replayRun(input(actions, id), missions);
      const viaWorker = await replayInWorker(input(actions, id));
      expect(viaWorker).toEqual(direct);
      // Valeurs plates, sérialisables (aucun objet du moteur).
      expect(JSON.parse(JSON.stringify(viaWorker))).toEqual(viaWorker);
    },
  );

  it("dépassement du budget coopératif dans le worker : ReplayBudgetError dans le processus principal", async () => {
    await expect(replayInWorker({ ...input(INITIATION_SOLUTION), budgetMs: -1 })).rejects.toBeInstanceOf(ReplayBudgetError);
  });

  it("mission inconnue : erreur ordinaire", async () => {
    await expect(replayInWorker(input([], "inconnue"))).rejects.toThrow(/Mission inconnue/);
  });
});

describe("ReplayPool : défauts du moteur contenus dans le worker", () => {
  it("allocation sans limite : le worker meurt sur sa limite de mémoire, le processus principal n'est pas touché", async () => {
    const pool = hostilePool();
    const heapBefore = process.memoryUsage().heapUsed;
    const error = await pool.run(input([cmd("__memoire__")])).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReplayAbortedError);
    expect((error as ReplayAbortedError).reason).toBe("memory");
    // Le tas du processus principal n'a pas absorbé l'allocation (le worker en a pris 256 Mo avant de mourir).
    expect(process.memoryUsage().heapUsed - heapBefore).toBeLessThan(64 * 1024 * 1024);
    expect(pool.stats()).toMatchObject({ workers: 0, active: 0, queued: 0 });
    // Un worker neuf traite la sauvegarde suivante.
    await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
    expect(pool.stats()).toMatchObject({ spawned: 2, failed: 1 });
  }, 30_000);

  it("boucle infinie : le délai dur arrête le worker, le suivant traite la sauvegarde suivante", async () => {
    const pool = hostilePool({ hardTimeoutMs: 400 });
    await pool.run(input([])); // worker prêt : le délai ne compte que le rejeu
    const t0 = performance.now();
    const error = await pool.run(input([cmd("__boucle__")])).catch((e: unknown) => e);
    const elapsed = performance.now() - t0;
    expect(error).toBeInstanceOf(ReplayAbortedError);
    expect((error as ReplayAbortedError).reason).toBe("timeout");
    expect(elapsed).toBeGreaterThanOrEqual(400);
    expect(elapsed).toBeLessThan(3000);
    expect(pool.stats()).toMatchObject({ workers: 0, active: 0 });
    await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
  });

  it("le délai dur ne compte pas l'attente dans la file", async () => {
    const pool = hostilePool({ maxWorkers: 1, hardTimeoutMs: 1500 });
    await pool.run(input([]));
    const first = pool.run(input([cmd("__pause__ 1000")]));
    const second = pool.run(input([cmd("__pause__ 1000")]));
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
  });

  it("erreur ordinaire du moteur : rejetée telle quelle, le worker reste en service", async () => {
    const pool = hostilePool();
    const error = await pool.run(input([cmd("__plante__")])).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("défaut du moteur de test");
    // Pile d'origine (dans le worker), pour le journal du serveur.
    expect((error as Error).stack).toContain("hostile-worker");
    await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
    expect(pool.stats()).toMatchObject({ spawned: 1, workers: 1 });
  });

  it("worker arrêté sans réponse : erreur (pas un refus de coût), remplacé ensuite", async () => {
    const pool = hostilePool();
    const error = await pool.run(input([cmd("__sortie__")])).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ReplayAbortedError);
    await expect(pool.run(input(INITIATION_SOLUTION))).resolves.toMatchObject({ captured: true });
  });
});

describe("ReplayPool : concurrence, file et réutilisation", () => {
  it("3 sauvegardes simultanées : 2 en cours, 1 en attente, toutes traitées", async () => {
    const pool = hostilePool();
    const runs = [0, 1, 2].map(() => pool.run(input([cmd("__pause__ 300"), ...INITIATION_SOLUTION])));
    expect(pool.stats()).toMatchObject({ active: 2, queued: 1 });
    const results = await Promise.all(runs);
    expect(results.every((r) => r.captured)).toBe(true);
    expect(pool.stats()).toMatchObject({ active: 0, queued: 0, workers: 2, spawned: 2, completed: 3 });
  });

  it("file pleine : refus immédiat (ReplayBusyError), les sauvegardes en cours aboutissent", async () => {
    const pool = hostilePool();
    const accepted = Array.from({ length: MAX_CONCURRENT_REPLAYS + MAX_QUEUED_REPLAYS }, () => pool.run(input([cmd("__pause__ 50")])));
    expect(pool.stats()).toMatchObject({ active: MAX_CONCURRENT_REPLAYS, queued: MAX_QUEUED_REPLAYS });
    await expect(pool.run(input([]))).rejects.toBeInstanceOf(ReplayBusyError);
    await expect(Promise.all(accepted)).resolves.toHaveLength(accepted.length);
    expect(pool.stats()).toMatchObject({ active: 0, queued: 0, workers: MAX_CONCURRENT_REPLAYS });
  }, 30_000);

  it("les workers sont réutilisés d'une sauvegarde à l'autre", async () => {
    const pool = hostilePool();
    for (let i = 0; i < 4; i++) await pool.run(input(INITIATION_SOLUTION));
    expect(pool.stats()).toMatchObject({ spawned: 1, workers: 1, completed: 4 });
  });

  it("sans réutilisation (next dev : code du moteur rechargé) : un worker neuf par sauvegarde, aucun ne reste", async () => {
    const pool = hostilePool({ reuseWorkers: false });
    for (let i = 0; i < 2; i++) await pool.run(input(INITIATION_SOLUTION));
    expect(pool.stats()).toMatchObject({ spawned: 2, completed: 2 });
    await until(() => pool.stats().workers === 0);
  });

  it("pool fermé : refuse les nouvelles sauvegardes", async () => {
    const pool = hostilePool();
    await pool.close();
    await expect(pool.run(input([]))).rejects.toThrow();
  });
});
