// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { SavedAction } from "./SavedAction";

/**
 * Partie enregistrée ; `null` s'il n'y en a pas.
 */
export type StoredRunResponse = { 
/**
 * Toujours vrai.
 */
readable: true, actions: Array<SavedAction>, startedAt: string, } | { 
/**
 * Toujours faux.
 */
readable: false, startedAt: string, };
