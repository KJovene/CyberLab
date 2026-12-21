// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { MissionDto } from "./MissionDto";
import type { RankPositionDto } from "./RankPositionDto";

/**
 * Catalogue avec l'avancement du joueur.
 */
export type MissionsResponse = { totalXp: number, maxXp: number, rank: RankPositionDto, missions: Array<MissionDto>, };
