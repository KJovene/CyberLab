import { OUTPUT_FLUSH_INTERVAL_MS } from "./protocol";

export type Stream = "stdout" | "stderr";

type Timer = unknown;

type Options = {
  intervalMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
};

/**
 * Regroupe la sortie d'un script avant de l'envoyer au thread principal : au plus un envoi par flux
 * et par intervalle (≤ 60 messages/s au total), pour qu'une boucle de `print` n'inonde pas l'interface.
 *
 * Le reste est envoyé par un minuteur, ou à l'écriture suivante si le worker est occupé (Python
 * synchrone : le minuteur ne tourne pas tant que le script s'exécute), ou par `flush()`.
 */
export class OutputBatcher {
  private readonly send: (stream: Stream, text: string) => void;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => Timer;
  private readonly clearTimer: (timer: Timer) => void;
  private buffers: Record<Stream, string> = { stdout: "", stderr: "" };
  private lastFlush = -Infinity;
  private timer: Timer | null = null;

  constructor(send: (stream: Stream, text: string) => void, options: Options = {}) {
    this.send = send;
    this.intervalMs = options.intervalMs ?? OUTPUT_FLUSH_INTERVAL_MS;
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  write(stream: Stream, text: string): void {
    if (!text) return;
    this.buffers[stream] += text;
    const elapsed = this.now() - this.lastFlush;
    if (elapsed >= this.intervalMs) this.flush();
    else if (this.timer === null) this.timer = this.setTimer(() => this.flush(), this.intervalMs - elapsed);
  }

  /** Envoie immédiatement ce qui reste (avant une demande de saisie, en fin d'exécution). */
  flush(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    const { stdout, stderr } = this.buffers;
    if (!stdout && !stderr) return;
    this.buffers = { stdout: "", stderr: "" };
    this.lastFlush = this.now();
    if (stdout) this.send("stdout", stdout);
    if (stderr) this.send("stderr", stderr);
  }
}

/** Message de sortie d'un worker, marqué du numéro de son exécution. */
export type OutputMessage = { type: Stream; runId: number; text: string };

/**
 * Sortie d'un worker sur plusieurs exécutions : chaque texte part avec le numéro de l'exécution en
 * cours au moment où il a été écrit. `begin` envoie d'abord ce qui reste (avec l'ancien numéro, que le
 * principal ignore) : une écriture tardive ne se retrouve jamais dans l'exécution suivante.
 */
export class RunOutput {
  private current = 0;
  private readonly batcher: OutputBatcher;

  constructor(post: (msg: OutputMessage) => void, options: Options = {}) {
    this.batcher = new OutputBatcher((type, text) => post({ type, runId: this.current, text }), options);
  }

  get runId(): number {
    return this.current;
  }

  begin(runId: number): void {
    this.batcher.flush();
    this.current = runId;
  }

  write(stream: Stream, text: string): void {
    this.batcher.write(stream, text);
  }

  flush(): void {
    this.batcher.flush();
  }
}
