import type { RunGateway } from "./ports/RunGateway";
import type { SessionGateway } from "./ports/SessionGateway";
import type { Timer } from "./ports/Timer";
import { RunSynchronizer } from "./RunSynchronizer";

/** Sauvegardes du joueur connecté, une par mission. Elles durent autant que l'application, pas que l'écran. */
export class RunSynchronizers {
  readonly #gateway: RunGateway;
  readonly #sessions: Pick<SessionGateway, "current">;
  readonly #timer: Timer;
  readonly #byMission = new Map<string, RunSynchronizer>();
  #ownerId: string | null = null;

  constructor(gateway: RunGateway, sessions: Pick<SessionGateway, "current">, timer: Timer) {
    this.#gateway = gateway;
    this.#sessions = sessions;
    this.#timer = timer;
  }

  /** Joueur connecté ; les parties d'un autre joueur sont abandonnées. */
  signedIn(userId: string): void {
    if (userId === this.#ownerId) return;
    for (const sync of this.#byMission.values()) sync.abandon();
    this.#byMission.clear();
    this.#ownerId = userId;
  }

  of(missionId: string): RunSynchronizer {
    if (this.#ownerId === null) throw new Error("Aucun joueur connecté.");
    let sync = this.#byMission.get(missionId);
    if (!sync) {
      sync = new RunSynchronizer(missionId, this.#ownerId, this.#gateway, this.#sessions, this.#timer);
      this.#byMission.set(missionId, sync);
    }
    return sync;
  }

  retry(): void {
    for (const sync of this.#byMission.values()) sync.retry();
  }

  flush(): void {
    for (const sync of this.#byMission.values()) sync.flush();
  }
}
