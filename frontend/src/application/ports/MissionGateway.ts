import type { MissionsResponse } from "@/domain/generated";

export interface MissionGateway {
  /** Catalogue avec l'avancement du joueur ; lève les erreurs de `application/errors.ts`. */
  list(): Promise<MissionsResponse>;
}
