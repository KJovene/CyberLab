/**
 * Worker JavaScript : le code du joueur s'exécute dans une fonction asynchrone isolée
 * (`await` autorisé au premier niveau), avec un `console` dont la sortie est regroupée et le `fetch`
 * simulé (aussi installé sur l'objet global, à la place du `fetch` natif).
 *
 * Le principal crée un worker neuf pour chaque exécution. Comme Node, l'exécution ne se termine
 * qu'une fois les minuteurs du script écoulés et ses requêtes réseau terminées (au plus `PENDING_TIMERS_LIMIT_MS`, puis avertissement) ;
 * une exception non rattrapée (rappel de minuteur, promesse rejetée) termine l'exécution avec le code 1.
 * « Arrêter » termine le worker (une boucle infinie JS ne peut pas être interrompue autrement).
 * N'importe ni le moteur ni le serveur : seulement le protocole et les utilitaires du runtime.
 */
import { RunOutput, type Stream } from "./output-batcher";
import type { MainToWorker, NetCall, NetResult, WorkerToMain } from "./protocol";
import { createSimulatedFetch } from "./sim-fetch";
import { scrubGlobals, TimerTracker } from "./worker-sandbox";

/** Attente maximale des minuteurs encore actifs une fois le script terminé. */
const PENDING_TIMERS_LIMIT_MS = 3000;

type WorkerScope = {
  postMessage(msg: WorkerToMain): void;
  addEventListener(type: string, listener: (e: Event) => void): void;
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

type AsyncFunctionConstructor = new (...args: string[]) => (...args: unknown[]) => Promise<unknown>;
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as AsyncFunctionConstructor;

function errorText(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return `Uncaught ${format(err)}`;
}

function format(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return errorText(value);
  if (typeof value === "function") return `[Function: ${value.name || "(anonymous)"}]`;
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function makeConsole() {
  const writer = (stream: Stream) => (...args: unknown[]) => output.write(stream, `${args.map(format).join(" ")}\n`);
  return {
    log: writer("stdout"),
    info: writer("stdout"),
    debug: writer("stdout"),
    warn: writer("stderr"),
    error: writer("stderr"),
  };
}

/** Première exception non rattrapée (hors fonction principale) : met fin à l'exécution. */
let failWith: ((err: unknown) => void) | null = null;
const tracker = new TimerTracker(native, (err) => failWith?.(err));

/** Requêtes réseau en attente de leur `net-result`, par numéro. */
const pendingNet = new Map<number, (result: NetResult) => void>();
let netSeq = 0;

/** Transmet un appel au principal (qui l'exécute sur le moteur) et attend sa réponse, sans bloquer. */
function netRequest(call: NetCall): Promise<NetResult> {
  const seq = ++netSeq;
  // Suivie : comme Node attend une connexion en cours, la fin du script attend la réponse.
  return tracker.track(
    new Promise<NetResult>((resolve) => {
      pendingNet.set(seq, resolve);
      post({ type: "net", runId: output.runId, call, seq });
    }),
  );
}

/** Réseau simulé de l'exécution en cours (mission) ; hors mission (Atelier), `fetch` échoue. */
let networkEnabled = false;
const offlineFetch = createSimulatedFetch(null);
const missionFetch = createSimulatedFetch(netRequest);

/**
 * `fetch` simulé : installé à la place du `fetch` natif sur l'objet global (non modifiable, non
 * configurable), donc aussi `globalThis.fetch` et `self.fetch`. Le worker étant neuf à chaque exécution,
 * il suit le réseau de l'exécution en cours.
 */
function fetch(input: unknown, init?: Parameters<typeof missionFetch>[1]) {
  return (networkEnabled ? missionFetch : offlineFetch)(input, init);
}

/** Variables fournies au script (paramètres de la fonction) : `console` et `fetch`. */
function sandboxGlobals(): Record<string, unknown> {
  return { console: makeConsole(), fetch };
}

async function run(msg: Extract<MainToWorker, { type: "run" }>): Promise<void> {
  output.begin(msg.runId);
  let exitCode = 0;
  const failure = new Promise<unknown>((resolve) => (failWith = resolve));
  const report = (err: unknown) => {
    output.write("stderr", `${errorText(err)}\n`);
    exitCode = 1;
  };
  networkEnabled = msg.network;
  try {
    const globals = sandboxGlobals();
    const fn = new AsyncFunction(...Object.keys(globals), `${msg.code}\n//# sourceURL=${encodeURI(msg.file)}`);
    const outcome = await Promise.race([
      fn(...Object.values(globals)).then(() => ({ failed: false as const })),
      failure.then((err) => ({ failed: true as const, err })),
    ]);
    if (outcome.failed) throw outcome.err;
    // Comme Node : attendre les minuteurs encore actifs (bornés), ou la première erreur.
    const limit = new Promise<"limit">((resolve) => native.setTimeout(() => resolve("limit"), PENDING_TIMERS_LIMIT_MS));
    const end = await Promise.race([tracker.whenIdle().then(() => "idle" as const), limit, failure.then((err) => ({ err }))]);
    if (typeof end === "object") throw end.err;
    if (end === "limit") {
      const count = tracker.clearAll();
      const requests = tracker.pendingOperations;
      const seconds = PENDING_TIMERS_LIMIT_MS / 1000;
      if (count > 0) {
        output.write("stderr", `Avertissement : ${count} minuteur(s) encore actif(s) après ${seconds} s, arrêté(s).\n`);
      }
      if (requests > 0) {
        output.write("stderr", `Avertissement : ${requests} requête(s) réseau sans réponse après ${seconds} s, abandonnée(s).\n`);
      }
    }
  } catch (err) {
    tracker.clearAll();
    report(err);
  }
  failWith = null;
  // Laisse passer les dernières microtâches (promesses résolues sans être attendues) avant de conclure.
  await new Promise((resolve) => native.setTimeout(resolve, 0));
  output.flush();
  post({ type: "done", runId: output.runId, exitCode });
}

scope.addEventListener("unhandledrejection", (e) => {
  e.preventDefault();
  failWith?.((e as PromiseRejectionEvent).reason);
});
scope.addEventListener("error", (e) => {
  e.preventDefault();
  failWith?.((e as ErrorEvent).error ?? (e as ErrorEvent).message);
});

scope.addEventListener("message", (e) => {
  const msg = (e as MessageEvent<MainToWorker>).data;
  if (msg.type === "init") {
    tracker.install(globalThis);
    scrubGlobals(globalThis, undefined, { fetch });
    post({ type: "ready" });
  } else if (msg.type === "run") void run(msg);
  else if (msg.type === "net-result" && msg.runId === output.runId) {
    const resolve = pendingNet.get(msg.seq);
    pendingNet.delete(msg.seq);
    resolve?.(msg.result);
  }
});
