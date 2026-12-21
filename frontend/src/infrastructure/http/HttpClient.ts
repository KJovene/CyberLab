import { ServiceUnavailableError, SignedOutError } from "@/application/errors";

type Method = "GET" | "POST" | "PUT" | "DELETE";

interface RequestOptions {
  /** Corps JSON déjà écrit. */
  json?: string;
  headers?: Record<string, string>;
  keepalive?: boolean;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Requêtes vers l'API du site, limitées dans le temps. Une réponse d'erreur est rendue telle quelle ; un réseau coupé
 * ou une réponse trop lente lève une exception.
 */
export class HttpClient {
  readonly #fetch: typeof fetch;

  constructor(fetchFunction: typeof fetch) {
    this.#fetch = fetchFunction;
  }

  async request(method: Method, path: string, { json, headers = {}, keepalive = false, timeoutMs = DEFAULT_TIMEOUT_MS }: RequestOptions = {}): Promise<Response> {
    const content = json === undefined ? { headers } : { body: json, headers: { "Content-Type": "application/json", ...headers } };
    try {
      return await this.#fetch(path, { method, keepalive, signal: AbortSignal.timeout(timeoutMs), ...content });
    } catch (error) {
      throw new ServiceUnavailableError(error);
    }
  }
}

/** Contenu JSON d'une réponse réussie ; sinon, l'erreur qui correspond à son statut. */
export async function readJson<T>(response: Response): Promise<T> {
  requireSuccess(response);
  return readBody<T>(response);
}

/** Contenu JSON d'une réponse, réussie ou non. */
export async function readBody<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new ServiceUnavailableError(error);
  }
}

export function requireSuccess(response: Response): void {
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) throw new ServiceUnavailableError(`HTTP ${response.status}`);
}
