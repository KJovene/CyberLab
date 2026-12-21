import { ServiceUnavailableError, UnknownMissionError } from "@/application/errors";
import type { RunGateway, SaveOptions, SaveResult } from "@/application/ports/RunGateway";
import type { SavedAction, SavedRunResponse, SaveRunRequest } from "@/domain/generated";
import type { SavedRun } from "@/domain/run";
import { readJson, requireSuccess, type HttpClient } from "./HttpClient";

/** Les requêtes `keepalive` en cours ne peuvent dépasser 64 Ko à elles toutes ; marge pour l'enveloppe. */
const KEEPALIVE_BUDGET_BYTES = 60_000;

const REFUSALS: Readonly<Record<number, SaveResult>> = {
  400: { kind: "invalid" },
  401: { kind: "signedOut" },
  409: { kind: "restarted" },
  413: { kind: "tooLong" },
  422: { kind: "tooHeavy" },
  429: { kind: "concurrent" },
};

/** Délai de l'en-tête `Retry-After` donné en secondes, sinon `null`. */
function retryAfterMs(response: Response): number | null {
  const seconds = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
  return Number.isNaN(seconds) ? null : seconds * 1000;
}

export class HttpRunGateway implements RunGateway {
  readonly #http: HttpClient;
  /** Dernière sauvegarde envoyée. */
  #saving: Promise<SaveResult> | null = null;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Attend la sauvegarde en cours : une mission quittée puis rouverte ne doit pas revenir à un état plus ancien. */
  async load(missionId: string): Promise<SavedRun | null> {
    await this.#saving;
    const response = await this.#http.request("GET", this.#path(missionId));
    if (response.status === 404) throw new UnknownMissionError(missionId);
    return readJson<SavedRun | null>(response);
  }

  save(missionId: string, startedAt: string, actions: readonly SavedAction[], options: SaveOptions = {}): Promise<SaveResult> {
    this.#saving = this.#put(missionId, { startedAt, actions: [...actions] }, options.leaving ?? false);
    return this.#saving;
  }

  async reset(missionId: string): Promise<void> {
    requireSuccess(await this.#http.request("DELETE", this.#path(missionId)));
  }

  async #put(missionId: string, run: SaveRunRequest, leaving: boolean): Promise<SaveResult> {
    const json = JSON.stringify(run);
    const keepalive = leaving && new TextEncoder().encode(json).length <= KEEPALIVE_BUDGET_BYTES;
    try {
      const response = await this.#http.request("PUT", this.#path(missionId), { json, keepalive });
      if (response.status === 503) return { kind: "busy", retryAfterMs: retryAfterMs(response) };
      const refusal = REFUSALS[response.status];
      if (refusal) return refusal;
      const { startedAt } = await readJson<SavedRunResponse>(response);
      return { kind: "saved", startedAt };
    } catch (error) {
      if (error instanceof ServiceUnavailableError) return { kind: "unreachable" };
      throw error;
    }
  }

  #path(missionId: string): string {
    return `/api/missions/${encodeURIComponent(missionId)}/run`;
  }
}
