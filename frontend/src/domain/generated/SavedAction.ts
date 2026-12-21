// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { RunAction } from "./RunAction";

/**
 * Élément du journal d'une partie enregistrée.
 */
export type SavedAction = RunAction | { type: string, [field: string]: unknown };
