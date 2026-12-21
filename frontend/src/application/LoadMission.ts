import type { Mission } from "@/domain/mission";
import type { RunKey, SavedRun } from "@/domain/run";
import { ServiceUnavailableError, SignedOutError, UnknownMissionError } from "./errors";
import type { MissionGateway } from "./ports/MissionGateway";
import type { RunGateway } from "./ports/RunGateway";
import type { SessionGateway } from "./ports/SessionGateway";
import type { RunSynchronizers } from "./RunSynchronizers";

export type MissionAccess =
  | { kind: "open"; playerId: string; mission: Mission; run: SavedRun | null }
  | { kind: "signedOut" }
  | { kind: "unknown" }
  | { kind: "unavailable" };

/** Réunit ce qu'il faut pour ouvrir l'écran d'une mission. */
export class LoadMission {
  readonly #sessions: Pick<SessionGateway, "current">;
  readonly #missions: MissionGateway;
  readonly #runs: RunGateway;
  readonly #saves: RunSynchronizers;

  constructor(sessions: Pick<SessionGateway, "current">, missions: MissionGateway, runs: RunGateway, saves: RunSynchronizers) {
    this.#sessions = sessions;
    this.#missions = missions;
    this.#runs = runs;
    this.#saves = saves;
  }

  async execute(missionId: string): Promise<MissionAccess> {
    try {
      const user = await this.#sessions.current();
      if (!user) return { kind: "signedOut" };
      const playerId = user.id;
      const [catalogue, run] = await Promise.all([this.#missions.list(), this.#latestRun({ playerId, missionId })]);
      const mission = catalogue.missions.find(({ id }) => id === missionId);
      return mission ? { kind: "open", playerId, mission, run } : { kind: "unknown" };
    } catch (error) {
      if (error instanceof SignedOutError) return { kind: "signedOut" };
      if (error instanceof UnknownMissionError) return { kind: "unknown" };
      if (error instanceof ServiceUnavailableError) return { kind: "unavailable" };
      throw error;
    }
  }

  /** Une partie que le serveur n'a pas encore passe avant la sienne, plus ancienne. */
  async #latestRun(key: RunKey): Promise<SavedRun | null> {
    const unsaved = await this.#saves.of(key).unsavedRun();
    if (!unsaved) return this.#runs.load(key.missionId);
    return { readable: true, startedAt: unsaved.startedAt, actions: [...unsaved.actions] };
  }
}
