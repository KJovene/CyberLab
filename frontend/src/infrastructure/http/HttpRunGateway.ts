import { OtherPlayerError, ServiceUnavailableError, UnknownMissionError } from "@/application/errors";
import type { RunGateway, SaveResult } from "@/application/ports/RunGateway";
import { PLAYER_HEADER, type ErrorResponse, type SavedRunResponse, type SaveRunRequest } from "@/domain/generated";
import type { RunKey, RunRecord, SavedRun } from "@/domain/run";
import { readBody, readJson, requireSuccess, type HttpClient } from "./HttpClient";

/** Les requêtes `keepalive` (qui survivent à la page) ne peuvent dépasser 64 Ko à elles toutes ; marge pour l'enveloppe. */
const KEEPALIVE_BUDGET_BYTES = 60_000;

/** Le serveur peut attendre 15 secondes avant de vérifier la partie. */
const SAVE_TIMEOUT_MS = 30_000;

const REFUSALS: Readonly<Record<number, SaveResult>> = {
  400: { kind: "invalid" },
  401: { kind: "signedOut" },
  413: { kind: "tooLong" },
  422: { kind: "tooHeavy" },
  429: { kind: "concurrent" },
};

/** Délai de l'en-tête `Retry-After` donné en secondes, sinon 0. */
const retryAfterMs = (response: Response): number => (Number.parseInt(response.headers.get("Retry-After") ?? "", 10) || 0) * 1000;

const isOtherPlayer = async (response: Response): Promise<boolean> =>
  response.status === 409 && (await readBody<ErrorResponse>(response)).code === "other-player";

/** Dit au serveur à qui est la partie : il refuse si un autre joueur s'est connecté entre-temps. */
const playerHeader = ({ playerId }: RunKey) => ({ [PLAYER_HEADER]: playerId });

async function toSaveResult(response: Response): Promise<SaveResult> {
  if (response.status === 503) return { kind: "unavailable", retryAfterMs: retryAfterMs(response) };
  if (response.status === 409) return { kind: (await isOtherPlayer(response)) ? "otherPlayer" : "restarted" };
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

  async save(key: RunKey, { startedAt, actions }: RunRecord): Promise<SaveResult> {
    const run: SaveRunRequest = { startedAt, actions: [...actions] };
    const json = JSON.stringify(run);
    const size = new TextEncoder().encode(json).length;
    const keepalive = this.#keepaliveBytes + size <= KEEPALIVE_BUDGET_BYTES;
    if (keepalive) this.#keepaliveBytes += size;
    try {
      const options = { json, headers: playerHeader(key), keepalive, timeoutMs: SAVE_TIMEOUT_MS };
      return await toSaveResult(await this.#http.request("PUT", this.#path(key.missionId), options));
    } catch (error) {
      if (error instanceof ServiceUnavailableError) return { kind: "unavailable", retryAfterMs: 0 };
      throw error;
    } finally {
      if (keepalive) this.#keepaliveBytes -= size;
    }
  }

  async reset(key: RunKey): Promise<void> {
    const response = await this.#http.request("DELETE", this.#path(key.missionId), { headers: playerHeader(key) });
    if (await isOtherPlayer(response)) throw new OtherPlayerError();
    requireSuccess(response);
  }

  #path(missionId: string): string {
    return `/api/missions/${encodeURIComponent(missionId)}/run`;
  }
}
