// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { ObjectiveState } from "./ObjectiveState";
import type { Phase } from "./Phase";

/**
 * Avancement de la partie.
 */
export type RunState = { phase: Phase, 
/**
 * Objectifs remplis, sur `total`.
 */
done: number, total: number, objectives: Array<ObjectiveState>, 
/**
 * Chemins vers le flag déjà suivis.
 */
paths: Array<string>, hintsUsed: number, 
/**
 * XP de cette partie seule ; 0 tant que le flag n'est pas validé.
 */
xp: number, };
