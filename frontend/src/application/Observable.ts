/** Prévient ses abonnés que quelque chose a changé. */
export class Observable {
  readonly #listeners = new Set<() => void>();

  /** Renvoie la fonction de désabonnement. Peut être passée seule en argument. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  protected notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
