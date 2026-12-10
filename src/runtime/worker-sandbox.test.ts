import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKED_GLOBALS, scrubGlobals, TimerTracker } from "./worker-sandbox";

describe("scrubGlobals", () => {
  it("rend les API réseau et de messagerie inaccessibles, sur l'objet global et toute sa chaîne de prototypes", () => {
    class Base {
      fetch() {
        return "réseau";
      }
      get indexedDB() {
        return "base";
      }
    }
    class Scope extends Base {
      postMessage() {
        return "message";
      }
    }
    const scope = new Scope() as Scope & Record<string, unknown>;
    scope.XMLHttpRequest = function XMLHttpRequest() {};
    scope.keep = "conservé";

    scrubGlobals(scope);

    for (const name of ["fetch", "indexedDB", "postMessage", "XMLHttpRequest", "WebSocket", "importScripts"]) {
      expect(scope[name], name).toBeUndefined();
    }
    expect(Object.getPrototypeOf(scope).postMessage).toBeUndefined();
    expect(Base.prototype.fetch).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(Base.prototype, "indexedDB")?.get).toBeUndefined();
    expect(scope.keep).toBe("conservé");
    expect(BLOCKED_GLOBALS).toContain("BroadcastChannel");

    // Impossible de les rétablir (module ES : mode strict).
    expect(() => {
      scope.fetch = () => "contourné";
    }).toThrow(TypeError);
    expect(() => Object.defineProperty(Base.prototype, "fetch", { value: () => "contourné" })).toThrow(TypeError);
    expect(() => delete (scope as Record<string, unknown>).fetch).toThrow(TypeError);
  });
});

describe("scrubGlobals : remplacements", () => {
  it("installe un remplaçant non modifiable et non configurable (fetch simulé), le reste de la chaîne étant nettoyé", () => {
    class Base {
      fetch() {
        return "réseau";
      }
    }
    const scope = new Base() as Base & Record<string, unknown>;
    const simulated = () => "simulé";
    scrubGlobals(scope, BLOCKED_GLOBALS, { fetch: simulated });
    expect(scope.fetch).toBe(simulated);
    expect(Base.prototype.fetch).toBeUndefined();
    const own = Object.getOwnPropertyDescriptor(scope, "fetch");
    expect(own).toMatchObject({ value: simulated, writable: false, configurable: false });
    expect(() => {
      scope.fetch = () => "contourné";
    }).toThrow(TypeError);
    expect(() => delete (scope as Record<string, unknown>).fetch).toThrow(TypeError);
    // Propriété propre déjà présente (worker) : remplacée aussi.
    const direct = { fetch: () => "réseau" } as Record<string, unknown>;
    scrubGlobals(direct, BLOCKED_GLOBALS, { fetch: simulated });
    expect(direct.fetch).toBe(simulated);
  });
});

describe("scrubGlobals : stockage du navigateur", () => {
  it("retire navigator.storage.getDirectory (OPFS), sur l'objet et son prototype", () => {
    class StorageManager {
      getDirectory() {
        return "opfs";
      }
      estimate() {
        return "ok";
      }
    }
    const storage = new StorageManager() as StorageManager & Record<string, unknown>;
    const scope = { navigator: { storage } } as Record<string, unknown>;
    scrubGlobals(scope);
    expect(storage.getDirectory).toBeUndefined();
    expect(StorageManager.prototype.getDirectory).toBeUndefined();
    expect(storage.estimate()).toBe("ok");
    expect(() => {
      storage.getDirectory = () => "contourné";
    }).toThrow(TypeError);
    // Sans navigator.storage : rien à faire.
    expect(() => scrubGlobals({})).not.toThrow();
  });
});

describe("TimerTracker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const scope: Record<string, unknown> = {};
    const errors: unknown[] = [];
    const tracker = new TimerTracker(
      { setTimeout, clearTimeout, setInterval, clearInterval },
      (err) => errors.push(err),
    );
    tracker.install(scope);
    type Fn = (cb: unknown, ms?: number, ...args: unknown[]) => number;
    return {
      tracker,
      errors,
      setTimeout: scope.setTimeout as Fn,
      setInterval: scope.setInterval as Fn,
      clearTimeout: scope.clearTimeout as (id: number) => void,
      clearInterval: scope.clearInterval as (id: number) => void,
    };
  }

  it("compte les minuteurs en attente et les oublie une fois exécutés ou annulés", () => {
    const t = setup();
    const seen: string[] = [];
    t.setTimeout((x: string) => seen.push(x), 10, "a");
    const id = t.setTimeout(() => seen.push("annulé"), 10);
    expect(t.tracker.size).toBe(2);
    t.clearTimeout(id);
    expect(t.tracker.size).toBe(1);
    vi.advanceTimersByTime(10);
    expect(seen).toEqual(["a"]);
    expect(t.tracker.size).toBe(0);
  });

  it("un setInterval reste en attente jusqu'à clearInterval ; clearAll annule tout et renvoie le nombre", () => {
    const t = setup();
    let n = 0;
    const id = t.setInterval(() => n++, 10);
    t.setInterval(() => n++, 10);
    t.setTimeout(() => n++, 1000);
    vi.advanceTimersByTime(30);
    expect(n).toBe(6);
    expect(t.tracker.size).toBe(3);
    t.clearInterval(id);
    expect(t.tracker.clearAll()).toBe(2);
    vi.advanceTimersByTime(2000);
    expect(n).toBe(6);
    expect(t.tracker.size).toBe(0);
  });

  it("signale l'erreur levée par un rappel au lieu de la laisser remonter", () => {
    const t = setup();
    t.setTimeout(() => {
      throw new Error("boum");
    }, 5);
    vi.advanceTimersByTime(5);
    expect(t.errors).toEqual([new Error("boum")]);
    expect(t.tracker.size).toBe(0);
  });

  it("whenIdle() se résout quand plus aucun minuteur n'est en attente, y compris ceux créés en chaîne", async () => {
    const t = setup();
    let done = false;
    t.setTimeout(() => t.setTimeout(() => {}, 10), 10);
    void t.tracker.whenIdle().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toBe(true);
  });
});

describe("TimerTracker : opérations suivies (requêtes réseau)", () => {
  const tracker = () =>
    new TimerTracker(
      { setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {} },
      () => {},
    );

  it("whenIdle attend la fin de l'opération, réussie ou non", async () => {
    const t = tracker();
    let finish!: (v: string) => void;
    const result = t.track(new Promise<string>((r) => (finish = r)));
    let idle = false;
    void t.whenIdle().then(() => (idle = true));
    await Promise.resolve();
    expect(idle).toBe(false);
    expect(t.pendingOperations).toBe(1);
    finish("ok");
    expect(await result).toBe("ok");
    await t.whenIdle();
    expect(idle).toBe(true);
    expect(t.pendingOperations).toBe(0);

    const failing = t.track(Promise.reject(new Error("x")));
    await expect(failing).rejects.toThrow("x");
    await t.whenIdle();
    expect(t.pendingOperations).toBe(0);
  });
});
