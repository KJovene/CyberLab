import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeRunner, type RunOptions, type WorkerLike } from "./CodeRunner";
import type { Lang, MainToWorker, WorkerToMain } from "./protocol";
import { beginSyncRequest, readSyncResponse } from "./sync-channel";

class FakeWorker implements WorkerLike {
  sent: MainToWorker[] = [];
  terminated = false;
  onmessage: ((e: MessageEvent<WorkerToMain>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  constructor(readonly lang: Lang) {}
  postMessage(msg: MainToWorker) {
    this.sent.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  emit(msg: WorkerToMain) {
    this.onmessage?.({ data: msg } as MessageEvent<WorkerToMain>);
  }
  get init() {
    const msg = this.sent.find((m) => m.type === "init");
    if (!msg || msg.type !== "init") throw new Error("pas d'init");
    return msg;
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const runner = new CodeRunner({
    createWorker: (lang) => {
      const w = new FakeWorker(lang);
      workers.push(w);
      return w;
    },
  });
  const statuses: string[] = [];
  runner.onStatus = (s) => statuses.push(s);
  return { runner, workers, statuses };
}

function opts(over: Partial<RunOptions> = {}): RunOptions & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    lang: "python",
    code: "print(1)",
    file: "main.py",
    network: null,
    onStdout: (t) => out.push(t),
    onStderr: (t) => err.push(t),
    onInputRequest: async () => "",
    out,
    err,
    ...over,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("CodeRunner sans isolation cross-origin", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("isSupported() est faux et run échoue avec un message clair, sans créer de worker", async () => {
    vi.stubGlobal("crossOriginIsolated", false);
    const { runner, workers } = setup();
    expect(runner.isSupported()).toBe(false);
    const o = opts();
    const onStderr = vi.fn();
    await expect(runner.run({ ...o, onStderr })).resolves.toEqual({ exitCode: 1 });
    expect(onStderr).toHaveBeenCalledWith("Python n'est pas disponible sur cette page (isolation cross-origin absente).");
    expect(workers).toHaveLength(0);
    expect(runner.status).toBe("idle");
  });
});

describe("CodeRunner", () => {
  beforeEach(() => vi.stubGlobal("crossOriginIsolated", true));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("isSupported() est vrai avec l'isolation cross-origin", () => {
    expect(setup().runner.isSupported()).toBe(true);
  });

  it("charge le worker Python à la demande, puis exécute et relaie la sortie", async () => {
    const { runner, workers, statuses } = setup();
    expect(workers).toHaveLength(0);
    const o = opts({ code: "print(sum(range(10)))", file: "calc.py" });
    const done = runner.run(o);
    expect(runner.status).toBe("loading");
    const [w] = workers;
    expect(w.init.sync).toBeInstanceOf(SharedArrayBuffer);
    expect(w.init.interrupt).toBeInstanceOf(SharedArrayBuffer);
    expect(w.sent.some((m) => m.type === "run")).toBe(false);

    w.emit({ type: "ready" });
    expect(runner.status).toBe("running");
    expect(w.sent.at(-1)).toEqual({ type: "run", lang: "python", code: "print(sum(range(10)))", file: "calc.py", network: false });
    w.emit({ type: "stdout", text: "45\n" });
    w.emit({ type: "stderr", text: "attention\n" });
    w.emit({ type: "done", exitCode: 0 });
    await expect(done).resolves.toEqual({ exitCode: 0 });
    expect(o.out).toEqual(["45\n"]);
    expect(o.err).toEqual(["attention\n"]);
    expect(statuses).toEqual(["loading", "running", "idle"]);

    // Deuxième exécution : même worker, déjà prêt.
    const again = runner.run(opts());
    expect(workers).toHaveLength(1);
    expect(runner.status).toBe("running");
    w.emit({ type: "done", exitCode: 3 });
    await expect(again).resolves.toEqual({ exitCode: 3 });
  });

  it("répond à input() via le canal synchrone et écrit la saisie dans la sortie", async () => {
    const { runner, workers } = setup();
    const onInputRequest = vi.fn(async () => "Kevin");
    const o = opts({ onInputRequest });
    const done = runner.run(o);
    const [w] = workers;
    w.emit({ type: "ready" });
    const seq = beginSyncRequest(w.init.sync);
    w.emit({ type: "input-request", prompt: "Nom ? ", seq });
    await flush();
    expect(onInputRequest).toHaveBeenCalledWith("Nom ? ");
    expect(readSyncResponse(w.init.sync)).toEqual({ ok: true, value: "Kevin" });
    expect(o.out).toEqual(["Nom ? Kevin\n"]);
    w.emit({ type: "done", exitCode: 0 });
    await done;
  });

  it("relaie les appels réseau au gestionnaire, ou répond « injoignable » sans réseau", async () => {
    const { runner, workers } = setup();
    const network = vi.fn(() => ({ ok: true as const, status: 200, body: "salut" }));
    const done = runner.run(opts({ network }));
    const [w] = workers;
    w.emit({ type: "ready" });
    expect(w.sent.at(-1)).toMatchObject({ type: "run", network: true });
    const call = { kind: "tcp" as const, host: "10.10.0.10", port: 22 };
    let seq = beginSyncRequest(w.init.sync);
    w.emit({ type: "net", call, seq });
    await flush();
    expect(network).toHaveBeenCalledWith(call);
    expect(readSyncResponse(w.init.sync)).toEqual({ ok: true, value: { ok: true, status: 200, body: "salut" } });
    w.emit({ type: "done", exitCode: 0 });
    await done;

    const offline = runner.run(opts());
    seq = beginSyncRequest(w.init.sync);
    w.emit({ type: "net", call, seq });
    await flush();
    expect(readSyncResponse(w.init.sync)).toMatchObject({ ok: true, value: { ok: false, error: "unreachable" } });
    w.emit({ type: "done", exitCode: 0 });
    await offline;
  });

  it("Arrêter : interrompt Python (SIGINT), réveille une attente de saisie, sans tuer le worker s'il rend la main", async () => {
    vi.useFakeTimers();
    const { runner, workers } = setup();
    const done = runner.run(opts({ onInputRequest: () => new Promise<string>(() => {}) }));
    const [w] = workers;
    w.emit({ type: "ready" });
    const seq = beginSyncRequest(w.init.sync);
    w.emit({ type: "input-request", prompt: "", seq });
    runner.stop();
    expect(Atomics.load(new Int32Array(w.init.interrupt), 0)).toBe(2);
    expect(readSyncResponse(w.init.sync)).toEqual({ cancelled: true });
    w.emit({ type: "stderr", text: "KeyboardInterrupt\n" });
    w.emit({ type: "done", exitCode: 130 });
    await expect(done).resolves.toEqual({ exitCode: 130 });
    vi.advanceTimersByTime(2000);
    expect(w.terminated).toBe(false);

    // Exécution suivante : le tampon d'interruption est remis à zéro.
    void runner.run(opts());
    expect(Atomics.load(new Int32Array(w.init.interrupt), 0)).toBe(0);
  });

  it("Arrêter : termine et recrée le worker Python s'il ne rend pas la main en 1 s", async () => {
    vi.useFakeTimers();
    const { runner, workers } = setup();
    const o = opts({ code: "while True: pass" });
    const done = runner.run(o);
    workers[0].emit({ type: "ready" });
    runner.stop();
    vi.advanceTimersByTime(999);
    expect(workers[0].terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(true);
    await expect(done).resolves.toEqual({ exitCode: 130 });
    expect(o.err.join("")).toMatch(/arrêtée/);
    expect(runner.status).toBe("idle");

    // Un message tardif de l'ancien worker n'atteint pas l'exécution suivante.
    const next = opts();
    void runner.run(next);
    expect(workers).toHaveLength(2);
    workers[0].emit({ type: "stdout", text: "fantôme" });
    expect(next.out).toEqual([]);
  });

  it("Arrêter pendant le chargement de Python termine le worker tout de suite", async () => {
    const { runner, workers } = setup();
    const done = runner.run(opts());
    runner.stop();
    expect(workers[0].terminated).toBe(true);
    await expect(done).resolves.toEqual({ exitCode: 130 });
  });

  it("Arrêter en JS termine le worker immédiatement ; le suivant est recréé", async () => {
    const { runner, workers } = setup();
    const done = runner.run(opts({ lang: "js", code: "while (true) {}", file: "boucle.js" }));
    const [w] = workers;
    expect(w.lang).toBe("js");
    w.emit({ type: "ready" });
    expect(w.sent.at(-1)).toMatchObject({ type: "run", lang: "js" });
    runner.stop();
    expect(w.terminated).toBe(true);
    await expect(done).resolves.toEqual({ exitCode: 130 });
    void runner.run(opts({ lang: "js" }));
    expect(workers).toHaveLength(2);
  });

  it("un échec de chargement affiche l'erreur, rend la main et recrée le worker ensuite", async () => {
    const { runner, workers } = setup();
    const o = opts();
    const done = runner.run(o);
    workers[0].emit({ type: "done", exitCode: 1, error: "réseau coupé" });
    await expect(done).resolves.toEqual({ exitCode: 1 });
    expect(o.err.join("")).toContain("réseau coupé");
    expect(workers[0].terminated).toBe(true);
    void runner.run(opts());
    expect(workers).toHaveLength(2);
  });

  it("refuse une exécution concurrente", async () => {
    const { runner } = setup();
    void runner.run(opts());
    await expect(runner.run(opts())).rejects.toThrow(/déjà en cours/);
  });

  it("dispose() termine les workers et rend la main", async () => {
    const { runner, workers } = setup();
    const done = runner.run(opts());
    workers[0].emit({ type: "ready" });
    runner.dispose();
    expect(workers[0].terminated).toBe(true);
    await expect(done).resolves.toEqual({ exitCode: 130 });
  });
});
