import type { Mission } from "@/domain/mission";
import type { SavedRun } from "@/domain/run";
import { ServiceUnavailableError, SignedOutError, UnknownMissionError } from "./errors";
import type { MissionGateway } from "./ports/MissionGateway";
import type { RunGateway } from "./ports/RunGateway";

export type MissionAccess =
  | { kind: "open"; mission: Mission; run: SavedRun | null }
  | { kind: "signedOut" }
  | { kind: "unknown" }
  | { kind: "unavailable" };

/** Réunit ce qu'il faut pour ouvrir l'écran d'une mission. */
export class LoadMission {
  readonly #missions: MissionGateway;
  readonly #runs: RunGateway;

  constructor(missions: MissionGateway, runs: RunGateway) {
    this.#missions = missions;
    this.#runs = runs;
  }

  async execute(missionId: string): Promise<MissionAccess> {
    try {
      const [catalogue, run] = await Promise.all([this.#missions.list(), this.#runs.load(missionId)]);
      const mission = catalogue.missions.find(({ id }) => id === missionId);
      return mission ? { kind: "open", mission, run } : { kind: "unknown" };
    } catch (error) {
      if (error instanceof SignedOutError) return { kind: "signedOut" };
      if (error instanceof UnknownMissionError) return { kind: "unknown" };
      if (error instanceof ServiceUnavailableError) return { kind: "unavailable" };
      throw error;
    }
  }
}
