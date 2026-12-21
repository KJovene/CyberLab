// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { SavedAction } from "./SavedAction";

/**
 * Partie envoyée par l'interface. Un résultat annoncé avec elle est ignoré.
 */
export type SaveRunRequest = { actions: Array<SavedAction>, 
/**
 * Début de la partie (ISO 8601), retenu à la première sauvegarde.
 */
startedAt?: string, };
