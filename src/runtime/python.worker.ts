/**
 * Worker Python : Pyodide auto-hébergé (`/pyodide/`), chargé à l'`init`.
 * - `sys.stdout`/`sys.stderr` → `OutputBatcher` (≤ 60 messages/s) ;
 * - `input()` et `sys.stdin` → requête bloquante `input-request` sur le canal synchrone ;
 * - « Arrêter » : le principal écrit SIGINT dans le tampon d'interruption (KeyboardInterrupt)
 *   et annule une éventuelle attente du canal.
 * N'importe ni le moteur ni le serveur : seulement le protocole et les utilitaires du runtime.
 */
import type { PyodideAPI } from "pyodide";
import { OutputBatcher, type Stream } from "./output-batcher";
import { EXIT_INTERRUPTED, type MainToWorker, type WorkerToMain } from "./protocol";
import { SyncCancelledError, SyncChannel } from "./sync-channel";

type WorkerScope = {
  postMessage(msg: WorkerToMain): void;
  onmessage: ((e: MessageEvent<MainToWorker>) => void) | null;
  location: { origin: string };
};

const scope = self as unknown as WorkerScope;
const post = (msg: WorkerToMain) => scope.postMessage(msg);
const batcher = new OutputBatcher((stream, text) => post({ type: stream, text }));

let pyodide: PyodideAPI | null = null;
let channel: SyncChannel | null = null;
let runScript: ((code: string, file: string) => number) | null = null;

/** Mise en place des flux et du lanceur, côté Python. */
const BOOTSTRAP = String.raw`
import builtins, io, linecache, sys, traceback
import _cyberlab_io


class _Output(io.TextIOBase):
    encoding = "utf-8"
    errors = "strict"

    def __init__(self, stream):
        self._stream = stream
        self.name = "<" + stream + ">"

    def writable(self):
        return True

    def isatty(self):
        return False

    def write(self, s):
        if not isinstance(s, str):
            raise TypeError(f"write() argument must be str, not {type(s).__name__}")
        if s:
            _cyberlab_io.write(self._stream, s)
        return len(s)


class _Input(io.TextIOBase):
    encoding = "utf-8"
    errors = "strict"
    name = "<stdin>"

    def readable(self):
        return True

    def isatty(self):
        return False

    def readline(self, size=-1):
        line = _cyberlab_io.read_line("")
        return "" if line is None else line + "\n"


def _input(prompt=""):
    line = _cyberlab_io.read_line(str(prompt))
    if line is None:
        raise EOFError("EOF when reading a line")
    return line


_streams = (_Output("stdout"), _Output("stderr"), _Input())


def _cyberlab_run(code, filename):
    sys.stdout, sys.stderr, sys.stdin = _streams
    builtins.input = _input
    # Lignes de source dans les tracebacks, comme pour un vrai fichier.
    linecache.cache[filename] = (len(code), None, code.splitlines(True), filename)
    namespace = {"__name__": "__main__", "__file__": filename, "__builtins__": builtins}
    try:
        exec(compile(code, filename, "exec"), namespace)
        return 0
    except SystemExit as exc:
        status = exc.code
        if status is None:
            return 0
        if isinstance(status, int):
            return status & 0xFF
        print(status, file=sys.stderr)
        return 1
    except BaseException as exc:
        # Sans le cadre du lanceur : la trace commence au script, comme avec « python fichier.py ».
        traceback.print_exception(type(exc), exc, exc.__traceback__.tb_next)
        return 130 if isinstance(exc, KeyboardInterrupt) else 1
`;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Appelé par `input()` : bloque jusqu'à la saisie ; `undefined` (→ EOFError) si annulé sans interruption. */
function readLine(prompt: string): string | undefined {
  batcher.flush();
  try {
    return String(channel!.request({ type: "input-request", prompt }));
  } catch (err) {
    if (!(err instanceof SyncCancelledError)) throw err;
    pyodide!.checkInterrupt(); // « Arrêter » : lève KeyboardInterrupt dans le script
    return undefined;
  }
}

/**
 * Importe Pyodide depuis public/pyodide/ à l'exécution (jamais empaqueté par le bundler).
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
    const indexURL = new URL("/pyodide/", scope.location.origin).href;
    const { loadPyodide } = await importPyodide(`${indexURL}pyodide.mjs`);
    const py = await loadPyodide({ indexURL });
    py.setInterruptBuffer(atomicInterruptBuffer(new Int32Array(msg.interrupt)));
    channel = new SyncChannel(msg.sync, (payload, seq) => post({ ...(payload as object), seq } as WorkerToMain));
    py.registerJsModule("_cyberlab_io", {
      write: (stream: Stream, text: string) => batcher.write(stream, text),
      read_line: readLine,
    });
    py.runPython(BOOTSTRAP);
    runScript = py.globals.get("_cyberlab_run");
    pyodide = py;
    post({ type: "ready" });
  } catch (err) {
    post({ type: "done", exitCode: 1, error: errorMessage(err) });
  }
}

function run(msg: Extract<MainToWorker, { type: "run" }>): void {
  let exitCode: number;
  try {
    exitCode = runScript!(msg.code, msg.file);
  } catch (err) {
    // Exception sortie du lanceur (par ex. « Arrêter » pendant l'affichage de la trace).
    const text = errorMessage(err);
    batcher.write("stderr", text.endsWith("\n") ? text : `${text}\n`);
    exitCode = /KeyboardInterrupt/.test(text) ? EXIT_INTERRUPTED : 1;
  }
  batcher.flush();
  post({ type: "done", exitCode });
}

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "init") void init(msg);
  else if (msg.type === "run") run(msg);
};
