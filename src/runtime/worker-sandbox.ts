/**
 * Bac à sable des workers d'exécution : le code du joueur partage l'objet global du worker.
 *
 * - `scrubGlobals` retire, de façon définitive, les API qui atteignent le vrai réseau (ou l'API
 *   authentifiée de l'appli, cookie de session compris), créent d'autres contextes ou parlent au
 *   thread principal. Le module `js` de Pyodide et `pyodide.http` passent par le même objet global :
 *   un seul nettoyage les couvre aussi. Le réseau simulé est injecté explicitement : `fetch` du worker JS
 *   est remplacé (même verrou) par sa version simulée ; `navigator.storage.getDirectory` (OPFS) est retiré aussi.
 * - `TimerTracker` suit les minuteurs créés par le script, pour attendre leur fin (JS) ou les annuler
 *   à la fin de l'exécution (Python), sans qu'un rappel tardif écrive dans l'exécution suivante.
 */

export const BLOCKED_GLOBALS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "EventSource",
  "WebTransport",
  "importScripts",
  "Worker",
  "SharedWorker",
  "BroadcastChannel",
  "indexedDB",
  "caches",
  "postMessage",
  "close",
] as const;

const BLOCKED: PropertyDescriptor = { value: undefined, writable: false, configurable: false, enumerable: false };

/** Méthodes de `navigator.storage` retirées : `getDirectory` ouvre le système de fichiers de l'origine (OPFS). */
export const BLOCKED_STORAGE_METHODS = ["getDirectory"] as const;

/**
 * Remplace chaque nom par `undefined` (non modifiable, non configurable) sur `target` et sa chaîne de
 * prototypes ; sur `target` lui-même, par `replacements[nom]` s'il est fourni.
 */
function scrub(target: object, names: readonly string[], replacements: Readonly<Record<string, unknown>> = {}): void {
  const locked = (o: object, name: string): PropertyDescriptor =>
    o === target && Object.hasOwn(replacements, name) ? { ...BLOCKED, value: replacements[name] } : BLOCKED;
  for (let o: object | null = target; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(o, name);
      if (own?.configurable) Object.defineProperty(o, name, locked(o, name));
    }
  }
  for (const name of names) {
    if (!Object.getOwnPropertyDescriptor(target, name)) Object.defineProperty(target, name, locked(target, name));
  }
}

/**
 * Remplace chaque nom par `undefined`, non modifiable et non configurable, sur l'objet global et sur
 * chaque prototype de sa chaîne (sinon `Object.getPrototypeOf(self).fetch` le rendrait) ; de même pour
 * `navigator.storage.getDirectory`. `replacements` : valeur installée à la place sur l'objet global
 * (même verrou), par exemple le `fetch` simulé. À appeler après avoir gardé les références dont le
 * worker a besoin (`postMessage` lié, minuteurs).
 */
export function scrubGlobals(
  global: object,
  names: readonly string[] = BLOCKED_GLOBALS,
  replacements: Readonly<Record<string, unknown>> = {},
): void {
  const storage = (global as { navigator?: { storage?: unknown } }).navigator?.storage;
  if (typeof storage === "object" && storage !== null) scrub(storage, BLOCKED_STORAGE_METHODS);
  scrub(global, names, replacements);
}

type NativeTimers = {
  setTimeout: (fn: () => void, ms?: number) => unknown;
  clearTimeout: (id: never) => void;
  setInterval: (fn: () => void, ms?: number) => unknown;
  clearInterval: (id: never) => void;
};

type Callback = (...args: unknown[]) => unknown;

/** Minuteurs du script : `setTimeout`/`setInterval` (et leurs `clear…`) installés sur l'objet global. */
export class TimerTracker {
  private readonly native: NativeTimers;
  private readonly onError: (err: unknown) => void;
  private readonly pending = new Map<unknown, "timeout" | "interval">();
  private idleWaiters: (() => void)[] = [];
  /** Opérations asynchrones en cours (requêtes réseau) : attendues comme des minuteurs. */
  private operations = 0;

  constructor(native: NativeTimers, onError: (err: unknown) => void) {
    this.native = native;
    this.onError = onError;
  }

  /** Minuteurs en attente. */
  get size(): number {
    return this.pending.size;
  }

  /** Opérations suivies (requêtes réseau) encore sans réponse. */
  get pendingOperations(): number {
    return this.operations;
  }

  /**
   * Suit une opération asynchrone : tant qu'elle n'est pas terminée, `whenIdle` ne se résout pas
   * (comme les connexions en attente d'un script Node). Son résultat est rendu tel quel.
   */
  track<T>(operation: Promise<T>): Promise<T> {
    this.operations++;
    const end = () => {
      this.operations--;
      this.notifyIfIdle();
    };
    operation.then(end, end);
    return operation;
  }

  install(global: object): void {
    const g = global as Record<string, unknown>;
    g.setTimeout = (cb: unknown, ms?: number, ...args: unknown[]) => this.add("timeout", cb, ms, args);
    g.setInterval = (cb: unknown, ms?: number, ...args: unknown[]) => this.add("interval", cb, ms, args);
    g.clearTimeout = g.clearInterval = (id: unknown) => this.remove(id);
  }

  /** Annule tous les minuteurs en attente ; renvoie leur nombre. */
  clearAll(): number {
    const count = this.pending.size;
    for (const id of [...this.pending.keys()]) this.remove(id);
    return count;
  }

  /** Se résout dès qu'aucun minuteur ni opération suivie n'est en attente. */
  whenIdle(): Promise<void> {
    if (this.pending.size === 0 && this.operations === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private add(kind: "timeout" | "interval", cb: unknown, ms: number | undefined, args: unknown[]): unknown {
    // Forme chaîne (`setTimeout("code", 10)`) : évaluée comme le ferait le navigateur.
    const fn: Callback = typeof cb === "function" ? (cb as Callback) : () => (0, eval)(String(cb));
    let id: unknown = undefined;
    const fire = () => {
      if (kind === "timeout") this.pending.delete(id);
      try {
        fn(...args);
      } catch (err) {
        this.onError(err);
      }
      this.notifyIfIdle();
    };
    id = kind === "timeout" ? this.native.setTimeout(fire, ms) : this.native.setInterval(fire, ms);
    this.pending.set(id, kind);
    return id;
  }

  private remove(id: unknown): void {
    const kind = this.pending.get(id);
    if (kind === undefined) return;
    this.pending.delete(id);
    if (kind === "timeout") this.native.clearTimeout(id as never);
    else this.native.clearInterval(id as never);
    this.notifyIfIdle();
  }

  private notifyIfIdle(): void {
    if (this.pending.size > 0 || this.operations > 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
