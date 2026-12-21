import { ServiceUnavailableError, SignedOutError } from "@/application/errors";

type Method = "GET" | "POST" | "PUT" | "DELETE";

interface RequestOptions {
  /** Corps JSON déjà écrit. */
  json?: string;
  keepalive?: boolean;
}

/** Requêtes vers l'API du site. Une réponse d'erreur est rendue telle quelle ; un réseau coupé lève une exception. */
export class HttpClient {
  readonly #fetch: typeof fetch;

  constructor(fetchFunction: typeof fetch) {
    this.#fetch = fetchFunction;
  }

  async request(method: Method, path: string, { json, keepalive = false }: RequestOptions = {}): Promise<Response> {
    const body = json === undefined ? {} : { body: json, headers: { "Content-Type": "application/json" } };
    try {
      return await this.#fetch(path, { method, keepalive, ...body });
    } catch (error) {
      throw new ServiceUnavailableError(error);
    }
  }
}

/** Contenu JSON d'une réponse réussie ; sinon, l'erreur qui correspond à son statut. */
export async function readJson<T>(response: Response): Promise<T> {
  requireSuccess(response);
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
