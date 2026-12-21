import type { RunKey } from "@/domain/run";
import type { RunGateway } from "./ports/RunGateway";
import type { Timer } from "./ports/Timer";
import { RunSynchronizer } from "./RunSynchronizer";

/** Sauvegardes des parties ouvertes depuis le chargement de l'application : elles durent autant qu'elle, pas que l'écran. */
export class RunSynchronizers {
  readonly #gateway: RunGateway;
  readonly #timer: Timer;
  readonly #byKey = new Map<string, RunSynchronizer>();

  constructor(gateway: RunGateway, timer: Timer) {
    this.#gateway = gateway;
    this.#timer = timer;
  }

  of(key: RunKey): RunSynchronizer {
    const name = JSON.stringify([key.playerId, key.missionId]);
    const sync = this.#byKey.get(name) ?? new RunSynchronizer(key, this.#gateway, this.#timer);
    this.#byKey.set(name, sync);
    return sync;
  }

  retry(): void {
    for (const sync of this.#byKey.values()) sync.retry();
  }

  flush(): void {
    for (const sync of this.#byKey.values()) sync.flush();
  }
}
