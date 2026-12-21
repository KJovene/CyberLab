import os from "node:os";
import { fileURLToPath } from "node:url";
import { chromium, expect, request, test, type Page } from "@playwright/test";
import { PlayerDatabase, type Player } from "../e2e/players.ts";
import { APPS, LONG_RUN, SOLUTION, STARTED_AT, type App } from "./apps.ts";
import { serveEngines, type EngineModule } from "./engines.ts";
import { installProbes, timeCommand } from "./probes.ts";
import { add, toTable, type Series } from "./stats.ts";

const TRIALS = Number(process.env.ESSAIS ?? 20);
/** Ralentissement du fil principal, comme « 6x slowdown » dans les outils de développement de Chrome. */
const SLOWDOWN = Number(process.env.RALENTISSEMENT ?? 6);

/** Navigateur neuf à chaque essai : ni cache, ni code déjà compilé. */
async function inFreshBrowser<T>(storageState: string | undefined, measure: (page: Page) => Promise<T>): Promise<T> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ storageState, viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const devtools = await context.newCDPSession(page);
    await devtools.send("Emulation.setCPUThrottlingRate", { rate: SLOWDOWN });
    return await measure(page);
  } finally {
    await browser.close();
  }
}

test("moteurs seuls", async ({}, info) => {
  const engines = await serveEngines();
  const series: Series = new Map();
  const inEmptyPage = <T>(measure: (page: Page) => Promise<T>) =>
    inFreshBrowser(undefined, async (page) => {
      await page.goto(`${engines.url}/vide.html`);
      return measure(page);
    });

  for (let trial = 0; trial < TRIALS; trial++) {
    const compile = await inEmptyPage((page) =>
      page.evaluate(async () => {
        const bytes = await (await fetch("/moteur.wasm")).arrayBuffer();
        const start = performance.now();
        await WebAssembly.compile(bytes);
        return performance.now() - start;
      }),
    );
    add(series, "Rust : compilation du module seule", compile);

    for (const [name, file] of [["Rust", "/rust.js"], ["TypeScript", "/typescript.js"]]) {
      const play = await inEmptyPage((page) =>
        page.evaluate(
          async ({ file, lines, startedAt }) => {
            const loadStart = performance.now();
            const engine = (await import(file)) as EngineModule;
            const loaded = performance.now();
            const run = engine.create(startedAt);
            const created = performance.now();
            const commands = lines.map((line) => {
              const start = performance.now();
              const { stdout } = engine.play(run, line);
              return { duration: performance.now() - start, stdout };
            });
            return { load: loaded - loadStart, create: created - loaded, commands };
          },
          { file, lines: SOLUTION.map(({ line }) => line), startedAt: STARTED_AT },
        ),
      );
      add(series, `${name} : chargement (fichier local, compilation, démarrage)`, play.load);
      add(series, `${name} : partie neuve`, play.create);
      SOLUTION.forEach(({ line, output }, i) => {
        expect(play.commands[i].stdout).toContain(output);
        add(series, `${name} : ${line.split(" ")[0]}${line.includes("-d") ? " -d" : ""} (commande ${i + 1})`, play.commands[i].duration);
      });

      const resume = await inEmptyPage((page) =>
        page.evaluate(
          async ({ file, actions, startedAt }) => {
            const engine = (await import(file)) as EngineModule;
            const start = performance.now();
            const run = engine.restore(startedAt, actions);
            const restored = performance.now();
            const { actions: played } = engine.play(run, "cat fichier-absent");
            return { duration: restored - start, command: performance.now() - restored, count: played.length };
          },
          { file, actions: LONG_RUN, startedAt: STARTED_AT },
        ),
      );
      expect(resume.count).toBe(LONG_RUN.length + 1);
      add(series, `${name} : reprise de ${LONG_RUN.length} actions`, resume.duration);
      add(series, `${name} : cat fichier-absent (commande ${LONG_RUN.length + 1})`, resume.command);
    }
  }
  engines.close();

  const browser = await chromium.launch();
  const machine = `${os.cpus()[0].model}, ${os.type()} ${os.release()}, Chromium ${browser.version()} sans fenêtre, fil principal ralenti ${SLOWDOWN} fois, charge ${os.loadavg()[0].toFixed(1)}`;
  await browser.close();
  const report = [machine, engines.sizes, toTable(series)].join("\n\n");
  console.log(`\n${report}\n`);
  await info.attach("moteurs", { body: report, contentType: "text/markdown" });
});

/** Compte d'essai d'une application, connecté une fois pour toutes. */
async function signIn(app: App, storageFile: string): Promise<{ database: PlayerDatabase; player: Player }> {
  const database = new PlayerDatabase(fileURLToPath(new URL(`../../backend/${app.database}`, import.meta.url)));
  const player = database.create("alice");
  const api = await request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
  const response = await api.post(app.signInPath, { data: { email: player.email, password: player.password } });
  expect(response.status(), `connexion à l'application ${app.name}`).toBe(200);
  await api.storageState({ path: storageFile });
  await api.dispose();
  return { database, player };
}

async function saveLongRun(app: App, storageState: string): Promise<void> {
  const api = await request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url }, storageState });
  const response = await api.put("/api/missions/initiation/run", { data: { startedAt: STARTED_AT, actions: LONG_RUN } });
  expect(response.status(), await response.text()).toBe(200);
  await api.dispose();
}

async function openMission(page: Page, app: App): Promise<number> {
  await installProbes(page);
  await page.goto(`${app.url}/missions/initiation`);
  return page.evaluate(() => window.readyAt);
}

/** Poids, une fois décompressés, des scripts et modules reçus par la page. */
const scriptWeight = (page: Page) =>
  page.evaluate(() =>
    (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .filter(({ name }) => /\.(js|wasm)(\?|$)/.test(name))
      .reduce((total, { decodedBodySize }) => total + decodedBodySize, 0),
  );

test("applications entières", async ({}, info) => {
  const series: Series = new Map();
  const weights: string[] = [];
  const players = await Promise.all(
    [APPS.next, APPS.current].map(async (app) => {
      const storage = info.outputPath(`session-${app.name}.json`);
      return { app, storage, ...(await signIn(app, storage)) };
    }),
  );

  for (let trial = 0; trial < TRIALS; trial++) {
    // Un essai de chaque application à tour de rôle : une machine plus lente un moment les touche toutes les deux.
    for (const { app, storage, database, player } of players) {
      database.deleteRun(player);
      await inFreshBrowser(storage, async (page) => {
        add(series, `${app.name} : mission neuve jouable`, await openMission(page, app));
        if (trial === 0) weights.push(`${app.name} : ${((await scriptWeight(page)) / 1024).toFixed(0)} Kio de scripts et de WebAssembly, décompressés`);
        for (const [i, { line, output }] of SOLUTION.entries()) {
          const { updated, painted } = await timeCommand(page, line, output);
          const name = `${app.name} : commande ${i + 1}, ${line.split(" ")[0]}`;
          add(series, `${name}, page à jour`, updated);
          add(series, `${name}, sortie peinte`, painted);
        }
      });

      database.deleteRun(player);
      await saveLongRun(app, storage);
      await inFreshBrowser(storage, async (page) => {
        add(series, `${app.name} : partie de ${LONG_RUN.length} actions jouable`, await openMission(page, app));
        const { updated, painted } = await timeCommand(page, "cat fichier-absent", "fichier-absent: ");
        add(series, `${app.name} : commande 201, page à jour`, updated);
        add(series, `${app.name} : commande 201, sortie peinte`, painted);
      });
    }
  }
  for (const { database } of players) database.close();

  const report = [weights.join("\n"), toTable(series)].join("\n\n");
  console.log(`\n${report}\n`);
  await info.attach("applications", { body: report, contentType: "text/markdown" });
});
