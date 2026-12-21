import type { MissionGateway } from "@/application/ports/MissionGateway";
import type { MissionsResponse } from "@/domain/generated";
import { readJson, type HttpClient } from "./HttpClient";

export class HttpMissionGateway implements MissionGateway {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  async list(): Promise<MissionsResponse> {
    return readJson<MissionsResponse>(await this.#http.request("GET", "/api/missions"));
  }
}
