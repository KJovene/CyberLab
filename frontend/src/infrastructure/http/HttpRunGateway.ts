import { ServiceUnavailableError, UnknownMissionError } from "@/application/errors";
import type { RunGateway, SaveResult } from "@/application/ports/RunGateway";
import type { SavedAction, SavedRunResponse, SaveRunRequest } from "@/domain/generated";
import type { SavedRun } from "@/domain/run";
import { readJson, requireSuccess, type HttpClient } from "./HttpClient";

/** Les requêtes `keepalive` (qui survivent à la page) ne peuvent dépasser 64 Ko à elles toutes ; marge pour l'enveloppe. */
const KEEPALIVE_BUDGET_BYTES = 60_000;

/** Le serveur peut attendre 15 secondes avant de vérifier la partie. */
const SAVE_TIMEOUT_MS = 30_000;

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

async function toSaveResult(response: Response): Promise<SaveResult> {
  if (response.status === 503) return { kind: "busy", retryAfterMs: retryAfterMs(response) };
  const refusal = REFUSALS[response.status];
  if (refusal) return refusal;
  const { startedAt } = await readJson<SavedRunResponse>(response);
  return { kind: "saved", startedAt };
}

export class HttpRunGateway implements RunGateway {
  readonly #http: HttpClient;
  #keepaliveBytes = 0;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  async load(missionId: string): Promise<SavedRun | null> {
    const response = await this.#http.request("GET", this.#path(missionId));
    if (response.status === 404) throw new UnknownMissionError(missionId);
    return readJson<SavedRun | null>(response);
  }

  async save(missionId: string, startedAt: string, actions: readonly SavedAction[]): Promise<SaveResult> {
    const run: SaveRunRequest = { startedAt, actions: [...actions] };
    const json = JSON.stringify(run);
    const size = new TextEncoder().encode(json).length;
    const keepalive = this.#keepaliveBytes + size <= KEEPALIVE_BUDGET_BYTES;
    if (keepalive) this.#keepaliveBytes += size;
    try {
      return await toSaveResult(await this.#http.request("PUT", this.#path(missionId), { json, keepalive, timeoutMs: SAVE_TIMEOUT_MS }));
    } catch (error) {
      if (error instanceof ServiceUnavailableError) return { kind: "unreachable" };
      throw error;
    } finally {
      if (keepalive) this.#keepaliveBytes -= size;
    }
  }

  async reset(missionId: string): Promise<void> {
    requireSuccess(await this.#http.request("DELETE", this.#path(missionId)));
  }

  #path(missionId: string): string {
    return `/api/missions/${encodeURIComponent(missionId)}/run`;
  }
}
