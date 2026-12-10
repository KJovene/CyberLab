/**
 * Worker Python : Pyodide auto-hébergé (`/pyodide/<version>/`), chargé à l'`init`.
 * - `sys.stdout`/`sys.stderr` → `RunOutput` (≤ 60 messages/s, chaque texte marqué de son exécution) ;
 * - `input()` et `sys.stdin` → requête bloquante `input-request` sur le canal synchrone ;
 * - « Arrêter » : le principal écrit SIGINT dans le tampon d'interruption (KeyboardInterrupt)
 *   et annule une éventuelle attente du canal ;
 * - bac à sable : après le chargement, les API réseau/messagerie sont retirées de l'objet global
 *   (aussi pour `import js` et `pyodide.http`) ; chaque exécution repart de builtins intacts, et ses
 *   tâches asyncio et minuteurs encore en attente sont annulés à la fin (avec un avertissement) ;
 * - pas de réseau simulé en Python (V1) : `import requests` lève une ImportError explicative
 *   (lanceur : `python-bootstrap.ts`) ; le réseau des scripts passe par `fetch` en JavaScript.
 * N'importe ni le moteur ni le serveur : seulement le protocole et les utilitaires du runtime.
 */
import type { PyodideAPI } from "pyodide";
import { RunOutput, type Stream } from "./output-batcher";
import { BOOTSTRAP } from "./python-bootstrap";
import { EXIT_INTERRUPTED, type MainToWorker, type WorkerToMain } from "./protocol";
import { SyncCancelledError, SyncChannel } from "./sync-channel";
import { PYODIDE_PATH } from "./pyodide-path";
import { scrubGlobals, TimerTracker } from "./worker-sandbox";

type WorkerScope = {
  postMessage(msg: WorkerToMain): void;
  addEventListener(type: string, listener: (e: Event) => void): void;
  location: { origin: string };
};

const scope = self as unknown as WorkerScope;
// Références gardées avant le nettoyage de l'objet global (le joueur n'y a pas accès).
const post = scope.postMessage.bind(scope);
const native = {
  setTimeout: setTimeout.bind(globalThis),
  clearTimeout: clearTimeout.bind(globalThis),
  setInterval: setInterval.bind(globalThis),
  clearInterval: clearInterval.bind(globalThis),
};

/** Sortie de l'exécution en cours (ou dernière) : chaque message porte le numéro de son exécution. */
const output = new RunOutput(post, {
  setTimer: native.setTimeout,
  clearTimer: (t) => native.clearTimeout(t as number),
});

/** Erreur d'un rappel JS (minuteur créé par le script, promesse) : écrite dans la sortie d'erreur. */
function reportCallbackError(err: unknown): void {
  const text = errorMessage(err);
  output.write("stderr", text.endsWith("\n") ? text : `${text}\n`);
}

const timers = new TimerTracker(native, reportCallbackError);

let pyodide: PyodideAPI | null = null;
let channel: SyncChannel | null = null;
let runScript: ((code: string, file: string) => number) | null = null;
let pendingTasks: ((cancel: boolean) => number) | null = null;


function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Appelé par `input()` : bloque jusqu'à la saisie. `undefined` (→ EOFError) si la saisie est refusée
 * (par ex. rappel exécuté après la fin du script) ou annulée sans interruption.
 */
function readLine(prompt: string): string | undefined {
  output.flush();
  try {
    return String(channel!.request({ type: "input-request", runId: output.runId, prompt }));
  } catch (err) {
    if (err instanceof SyncCancelledError) pyodide!.checkInterrupt(); // « Arrêter » : KeyboardInterrupt
    return undefined;
  }
}

/**
 * Importe Pyodide depuis public/pyodide/<version>/ à l'exécution (jamais empaqueté par le bundler).
 *
 * Turbopack démarre tout worker comme un worker « classique » (ses morceaux sont chargés par
 * `importScripts`), même avec `{ type: "module" }`. Pyodide refuse les workers classiques : il le
 * détecte, à l'évaluation de pyodide.mjs, en appelant `importScripts`. Il n'a pourtant besoin que de
 * `import()` dynamique, disponible dans les workers classiques des navigateurs visés (Chrome, Safari ≥ 15,
 * Firefox ≥ 114). On masque donc `importScripts` le temps de cette évaluation, puis on le rétablit.
 */
async function importPyodide(url: string): Promise<typeof import("pyodide")> {
  const g = globalThis as { importScripts?: unknown };
  const hadOwn = Object.prototype.hasOwnProperty.call(g, "importScripts");
  const saved = g.importScripts;
  g.importScripts = undefined;
  try {
    return (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as typeof import("pyodide");
  } finally {
    if (hadOwn) g.importScripts = saved;
    else delete g.importScripts;
  }
}

/**
 * Tampon d'interruption lu et remis à zéro atomiquement.
 *
 * Pyodide (314) vérifie le signal par `v = buffer[0]; buffer[0] = 0` sans `Atomics` : un SIGINT écrit
 * par le thread principal entre ces deux instructions est effacé. Dans une boucle serrée la vérification
 * a lieu des millions de fois par seconde, et sous WebKit « Arrêter » se perdait ainsi une fois sur deux.
 * Pyodide n'utilise que `[0]` en lecture/écriture : on lui passe un objet dont la lecture est un
 * `Atomics.exchange(…, 0)` et dont l'écriture (la remise à zéro, déjà faite) est ignorée.
 */
function atomicInterruptBuffer(shared: Int32Array): Int32Array {
  const buffer = {
    get 0() {
      return Atomics.exchange(shared, 0, 0);
    },
    set 0(_value: number) {},
  };
  return buffer as unknown as Int32Array;
}

async function init(msg: Extract<MainToWorker, { type: "init" }>): Promise<void> {
  try {
    const indexURL = new URL(PYODIDE_PATH, scope.location.origin).href;
    const { loadPyodide } = await importPyodide(`${indexURL}pyodide.mjs`);
    const py = await loadPyodide({ indexURL });
    py.setInterruptBuffer(atomicInterruptBuffer(new Int32Array(msg.interrupt)));
    channel = new SyncChannel(msg.sync, (payload, seq) => post({ ...(payload as object), seq } as WorkerToMain));
    // Bac à sable : plus de réseau réel ni de messagerie pour le script (et pour `import js`).
    timers.install(globalThis);
    scrubGlobals(globalThis);
    py.registerJsModule("_cyberlab_io", {
      write: (stream: Stream, text: string) => output.write(stream, text),
      read_line: readLine,
    });
    py.runPython(BOOTSTRAP);
    runScript = py.globals.get("_cyberlab_run");
    pendingTasks = py.globals.get("_cyberlab_pending_tasks");
    pyodide = py;
    post({ type: "ready" });
  } catch (err) {
    post({ type: "done", runId: 0, exitCode: 1, error: errorMessage(err) });
  }
}

/** Laisse tourner la boucle d'évènements du worker (minuteurs et MessageChannel déjà planifiés). */
const tick = () => new Promise<void>((resolve) => native.setTimeout(resolve, 0));

/**
 * Fin d'exécution : annule ce qui attend encore et le signale. Les tâches asyncio annulées reçoivent
 * leur `CancelledError` avant la fin de l'exécution (quelques tours de boucle) : sinon elles resteraient
 * en attente, et leur sortie arriverait pendant l'exécution suivante.
 */
async function cancelLeftovers(): Promise<void> {
  let count = 0;
  try {
    count = pendingTasks!(true);
    for (let round = 0; round < 20 && pendingTasks!(false) > 0; round++) await tick();
  } catch (err) {
    reportCallbackError(err);
  }
  count += timers.clearAll();
  if (count > 0) {
    // Sans nombre : selon le navigateur, Pyodide planifie asyncio par minuteurs ou par MessageChannel.
    output.write("stderr", "Avertissement : des tâches encore en attente (asyncio, minuteurs) ont été annulées à la fin du script.\n");
  }
}

async function run(msg: Extract<MainToWorker, { type: "run" }>): Promise<void> {
  output.begin(msg.runId);
  let exitCode: number;
  try {
    exitCode = runScript!(msg.code, msg.file);
  } catch (err) {
    // Exception sortie du lanceur (par ex. « Arrêter » pendant l'affichage de la trace).
    const text = errorMessage(err);
    output.write("stderr", text.endsWith("\n") ? text : `${text}\n`);
    exitCode = /KeyboardInterrupt/.test(text) ? EXIT_INTERRUPTED : 1;
  }
  await cancelLeftovers();
  output.flush();
  post({ type: "done", runId: output.runId, exitCode });
}

// Erreurs de rappels hors du script principal : écrites, sans faire échouer le worker côté principal.
scope.addEventListener("unhandledrejection", (e) => {
  e.preventDefault();
  reportCallbackError((e as PromiseRejectionEvent).reason);
});
scope.addEventListener("error", (e) => {
  e.preventDefault();
  reportCallbackError((e as ErrorEvent).error ?? (e as ErrorEvent).message);
});

scope.addEventListener("message", (e) => {
  const msg = (e as MessageEvent<MainToWorker>).data;
  if (msg.type === "init") void init(msg);
  else if (msg.type === "run") void run(msg);
});
