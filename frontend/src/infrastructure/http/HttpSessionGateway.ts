import { ServiceUnavailableError } from "@/application/errors";
import type { LoginResult, SessionGateway } from "@/application/ports/SessionGateway";
import type { LoginRequest, SessionResponse, UserDto } from "@/domain/generated";
import { readJson, requireSuccess, type HttpClient } from "./HttpClient";

export class HttpSessionGateway implements SessionGateway {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  async current(): Promise<UserDto | null> {
    const response = await this.#http.request("GET", "/api/session");
    return response.status === 401 ? null : (await readJson<SessionResponse>(response)).user;
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const credentials: LoginRequest = { email, password };
    try {
      const response = await this.#http.request("POST", "/api/auth/connexion", { json: JSON.stringify(credentials) });
      if (response.status === 401) return { kind: "refused" };
      if (response.status === 429) return { kind: "throttled" };
      return { kind: "signedIn", user: (await readJson<SessionResponse>(response)).user };
    } catch (error) {
      if (error instanceof ServiceUnavailableError) return { kind: "failed" };
      throw error;
    }
  }

  async logout(): Promise<void> {
    requireSuccess(await this.#http.request("POST", "/api/auth/deconnexion"));
  }
}
