/**
 * Worker JavaScript : le code du joueur s'exécute dans une fonction asynchrone isolée
 * (`await` autorisé au premier niveau), avec un `console` dont la sortie est regroupée.
 * « Arrêter » termine le worker (une boucle infinie JS ne peut pas être interrompue autrement).
 * N'importe ni le moteur ni le serveur : seulement le protocole et les utilitaires du runtime.
 */
import { OutputBatcher, type Stream } from "./output-batcher";
import type { MainToWorker, WorkerToMain } from "./protocol";

type WorkerScope = {
  postMessage(msg: WorkerToMain): void;
  onmessage: ((e: MessageEvent<MainToWorker>) => void) | null;
};

const scope = self as unknown as WorkerScope;
const post = (msg: WorkerToMain) => scope.postMessage(msg);
const batcher = new OutputBatcher((stream, text) => post({ type: stream, text }));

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
  const writer = (stream: Stream) => (...args: unknown[]) => batcher.write(stream, `${args.map(format).join(" ")}\n`);
  return {
    log: writer("stdout"),
    info: writer("stdout"),
    debug: writer("stdout"),
    warn: writer("stderr"),
    error: writer("stderr"),
  };
}

async function run(msg: Extract<MainToWorker, { type: "run" }>): Promise<void> {
  let exitCode = 0;
  try {
    const fn = new AsyncFunction("console", `${msg.code}\n//# sourceURL=${encodeURI(msg.file)}`);
    await fn(makeConsole());
  } catch (err) {
    batcher.write("stderr", `${errorText(err)}\n`);
    exitCode = 1;
  }
  batcher.flush();
  post({ type: "done", exitCode });
}

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "init") post({ type: "ready" });
  else if (msg.type === "run") void run(msg);
};
