// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { RankDto } from "./RankDto";

export type RankPositionDto = { current: RankDto, 
/**
 * `null` au dernier rang.
 */
next: RankDto | null, 
/**
 * Chemin parcouru jusqu'au rang suivant, de 0 à 1.
 */
progress: number, };
