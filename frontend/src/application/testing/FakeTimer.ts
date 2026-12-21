import type { Timer } from "../ports/Timer";

/** Minuteur avancé à la main. */
export class FakeTimer implements Timer {
  #now = 0;
  readonly #pending = new Set<{ at: number; callback: () => void }>();

  after(delayMs: number, callback: () => void): () => void {
    const entry = { at: this.#now + delayMs, callback };
    this.#pending.add(entry);
    return () => this.#pending.delete(entry);
  }

  get pending(): number {
    return this.#pending.size;
  }

  async advance(ms: number): Promise<void> {
    this.#now += ms;
    for (const entry of [...this.#pending].filter(({ at }) => at <= this.#now)) {
      this.#pending.delete(entry);
      entry.callback();
    }
    await settle();
  }
}

/** Laisse s'exécuter les suites de promesses déjà résolues. */
export const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
